"use client";

import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Viewport,
  type XYPosition,
} from "@xyflow/react";
import { ArrowLeft, NotebookPen } from "lucide-react";
import {
  AUTO_HEIGHT,
  BOARD_COLORS,
  DEFAULT_SIZE,
  frameFirst,
  newId,
  toFlowEdge,
  toFlowNode,
  toStored,
  type BoardColor,
  type BoardEdge,
  type BoardNode,
  type BoardNodeData,
  type ShapeKind,
  type StoredEdge,
  type StoredNode,
  type TextSize,
} from "@/lib/board";
import type { Category, Status, Task } from "@/lib/types";
import { setTaskDoneAction } from "@/app/(app)/actions";
import { renameBoardAction } from "@/app/(app)/plan/actions";
import { useTaskEditor } from "@/components/tasks/task-editor";
import { BoardContext, type BoardApi } from "./board-context";
import { NODE_TYPES } from "./nodes";
import { ArrowMarkers, EDGE_TYPES } from "./flow-edge";
import { SelectionBar, TaskPicker, Toolbar, TOOL_KEYS, type Tool } from "./toolbar";
import { useBoardSave } from "./use-board-save";
import { SaveProblem, SaveStatus } from "@/components/save-status";
import { AskAI, useAssistant, useAssistantPage } from "@/components/chat/assistant";
import { AddToNote } from "@/components/notes/add-to-note";
import { rememberCopied } from "@/lib/board-clipboard";
import { layoutItems, sidesFor } from "@/lib/board-layout";

type Props = {
  boardId: string;
  title: string;
  version: number;
  initial: { nodes: StoredNode[]; edges: StoredEdge[] };
  tasks: Task[];
  categories: Category[];
};

export function BoardEditor(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

// ── Geometry helpers ─────────────────────────────

const GRID = 16;
const DELETE_KEYS = ["Backspace", "Delete"];
const snap = (v: number) => Math.round(v / GRID) * GRID;

function sizeOf(n: BoardNode) {
  const d = n.type === "shape" ? DEFAULT_SIZE[n.data.shape ?? "box"] : DEFAULT_SIZE[n.type];
  return {
    w: n.measured?.width ?? n.width ?? d.w,
    h: n.measured?.height ?? n.height ?? d.h ?? 48,
  };
}

/** Position on the canvas (frames are never nested, so one level is enough). */
function absOf(n: BoardNode, byId: Map<string, BoardNode>): XYPosition {
  const p = n.parentId ? byId.get(n.parentId) : undefined;
  return p ? { x: p.position.x + n.position.x, y: p.position.y + n.position.y } : n.position;
}

function withoutParent(n: BoardNode): BoardNode {
  const copy = { ...n };
  delete copy.parentId;
  return copy;
}

/**
 * Keeps frames honest: an item belongs to the frame its center sits in (the smallest,
 * if frames overlap), and leaves a frame once it's moved out. Runs after moves,
 * resizes, adds and pastes, so what you see is what moves together.
 */
function regroup(all: BoardNode[]): BoardNode[] {
  const frames = all.filter((n) => n.type === "frame");
  if (!frames.length && !all.some((n) => n.parentId)) return all;
  const byId = new Map(all.map((n) => [n.id, n]));
  const contains = (f: BoardNode, x: number, y: number) => {
    const s = sizeOf(f);
    return x >= f.position.x && x <= f.position.x + s.w && y >= f.position.y && y <= f.position.y + s.h;
  };
  return frameFirst(
    all.map((n) => {
      if (n.type === "frame") return n;
      const a = absOf(n, byId);
      const s = sizeOf(n);
      const cx = a.x + s.w / 2;
      const cy = a.y + s.h / 2;
      const current = n.parentId ? byId.get(n.parentId) : undefined;
      if (current && contains(current, cx, cy)) return n;
      let best: BoardNode | undefined;
      let bestArea = Infinity;
      for (const f of frames) {
        const fs = sizeOf(f);
        if (contains(f, cx, cy) && fs.w * fs.h < bestArea) {
          best = f;
          bestArea = fs.w * fs.h;
        }
      }
      if (!best) return n.parentId ? { ...withoutParent(n), position: a } : n;
      return { ...n, parentId: best.id, position: { x: a.x - best.position.x, y: a.y - best.position.y } };
    }),
  );
}

const deselectNodes = (ns: BoardNode[]) => ns.map((n) => (n.selected ? { ...n, selected: false } : n));
const deselectEdges = (es: BoardEdge[]) => es.map((e) => (e.selected ? { ...e, selected: false } : e));

function useIsTouch() {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setTouch(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return touch;
}

/** Copied items, shared between boards while the app is open. */
type Payload = { nodes: BoardNode[]; edges: BoardEdge[]; text: string; pastes: number };
let clipboard: Payload | null = null;

type Snap = { nodes: BoardNode[]; edges: BoardEdge[] };

// ── Editor ───────────────────────────────────────

function Canvas({ boardId, title, version, initial, tasks, categories }: Props) {
  const rf = useReactFlow<BoardNode, BoardEdge>();
  const { openTask } = useTaskEditor();
  const isTouch = useIsTouch();
  const wrapper = useRef<HTMLDivElement>(null);

  const [start] = useState(() => ({
    nodes: frameFirst(initial.nodes.map(toFlowNode)),
    edges: initial.edges.map(toFlowEdge),
  }));
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>(start.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<BoardEdge>(start.edges);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // ── Undo / redo ──
  const past = useRef<Snap[]>([]);
  const future = useRef<Snap[]>([]);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const syncHistory = useCallback(() => setHistory({ undo: past.current.length, redo: future.current.length }), []);

  const snapshot = useCallback(() => {
    past.current.push({ nodes: rf.getNodes(), edges: rf.getEdges() });
    if (past.current.length > 100) past.current.shift();
    future.current = [];
    syncHistory();
  }, [rf, syncHistory]);

  const step = useCallback(
    (from: { current: Snap[] }, to: { current: Snap[] }) => {
      const snapTo = from.current.pop();
      if (!snapTo) return;
      to.current.push({ nodes: rf.getNodes(), edges: rf.getEdges() });
      setNodes(snapTo.nodes);
      setEdges(snapTo.edges);
      setEditingId(null);
      syncHistory();
    },
    [rf, setNodes, setEdges, syncHistory],
  );
  const undo = useCallback(() => step(past, future), [step]);
  const redo = useCallback(() => step(future, past), [step]);

  // ── Saving ──
  const onRemote = useCallback(
    (c: { nodes: StoredNode[]; edges: StoredEdge[] }) => {
      setNodes(frameFirst(c.nodes.map(toFlowNode)));
      setEdges(c.edges.map(toFlowEdge));
      setEditingId(null);
      past.current = [];
      future.current = [];
      syncHistory();
    },
    [setNodes, setEdges, syncHistory],
  );
  const save = useBoardSave({ boardId, version, nodes, edges, onRemote });

  // ── The assistant beside the board ──
  const { open: chatOpen, ask } = useAssistant();
  // The chat was the last thing used, so board shortcuts (S, Delete, ⌘Z…) stay off.
  const [chatUsed, setChatUsed] = useState(false);
  const inChat = chatOpen && chatUsed;
  useEffect(() => {
    const onUse = (e: Event) => setChatUsed(e.target instanceof Element && !!e.target.closest("[data-assistant]"));
    document.addEventListener("pointerdown", onUse, true);
    document.addEventListener("focusin", onUse);
    return () => {
      document.removeEventListener("pointerdown", onUse, true);
      document.removeEventListener("focusin", onUse);
    };
  }, []);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  // What's selected, as text, so moving things around doesn't redraw the chat.
  const picked = useMemo(() => {
    const ids = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
    for (const n of nodes) if (n.parentId && ids.has(n.parentId)) ids.add(n.id); // a frame brings its contents
    return JSON.stringify({ items: [...ids], count: nodes.filter((n) => ids.has(n.id) && n.type !== "frame").length });
  }, [nodes]);

  /** Loads what the assistant changed, and moves the view if it added something out of sight. */
  const showChanges = useCallback(async () => {
    const before = new Set(rf.getNodes().map((n) => n.id));
    await saveRef.current.checkRemote();
    setTimeout(() => {
      const added = rf.getNodes().filter((n) => !before.has(n.id));
      const view = wrapper.current?.getBoundingClientRect();
      if (!added.length || !view) return;
      const b = rf.getNodesBounds(added);
      const from = rf.flowToScreenPosition({ x: b.x, y: b.y });
      const to = rf.flowToScreenPosition({ x: b.x + b.width, y: b.y + b.height });
      const visible = from.x >= view.left && from.y >= view.top + 56 && to.x <= view.right && to.y <= view.bottom - 64;
      if (!visible) void rf.fitView({ nodes: added, padding: { top: "96px", bottom: "88px", x: "32px" }, maxZoom: 1, duration: 400 });
    }, 80);
  }, [rf]);

  useAssistantPage(
    useMemo(
      () => ({
        board: {
          id: boardId,
          title,
          ...(JSON.parse(picked) as { items: string[]; count: number }),
          onClearSelection: () => setNodes(deselectNodes),
          beforeSend: () => saveRef.current.flushNow(),
          onChanged: () => void showChanges(),
        },
      }),
      [boardId, title, picked, setNodes, showChanges],
    ),
  );

  // Opening the chat narrows the board: slide the view so what was in the middle stays there.
  const width = useRef(0);
  useEffect(() => {
    // Reports after the layout effect below, which therefore still sees the old width.
    const seen = new ResizeObserver(([e]) => {
      width.current = e.contentRect.width;
    });
    if (wrapper.current) seen.observe(wrapper.current);
    return () => seen.disconnect();
  }, []);
  useLayoutEffect(() => {
    const change = width.current && wrapper.current ? wrapper.current.clientWidth - width.current : 0;
    if (!change) return;
    const vp = rf.getViewport();
    void rf.setViewport({ ...vp, x: vp.x + change / 2 });
  }, [chatOpen, rf]);

  const toTasks = useCallback(() => {
    const { count } = JSON.parse(picked) as { count: number };
    ask(count === 1 ? "Turn this note into a task" : "Turn these notes into tasks");
  }, [picked, ask]);

  // ── Tasks (task cards show the live task) ──
  const [doneOverride, setDoneOverride] = useState<Record<string, Status>>({});
  const [, startTask] = useTransition();
  const taskMap = useMemo(
    () => new Map(tasks.map((t) => [t.id, doneOverride[t.id] ? { ...t, status: doneOverride[t.id] } : t])),
    [tasks, doneOverride],
  );
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const toggleTask = useCallback((task: Task) => {
    const next: Status = task.status === "done" ? "todo" : "done";
    setDoneOverride((o) => ({ ...o, [task.id]: next }));
    startTask(async () => {
      await setTaskDoneAction(task.id, next === "done");
      setDoneOverride((o) => {
        const copy = { ...o };
        delete copy[task.id];
        return copy;
      });
    });
  }, []);

  // ── Adding items ──
  const viewCenter = useCallback((): XYPosition => {
    const r = wrapper.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height * 0.45 });
  }, [rf]);

  /** The free area nearest (x, y) for a w×h block, so new things don't land on old ones. */
  const freeSpot = useCallback(
    (x: number, y: number, w: number, h: number): XYPosition => {
      const current = rf.getNodes();
      const byId = new Map(current.map((n) => [n.id, n]));
      const rects = current.filter((n) => n.type !== "frame").map((n) => ({ ...absOf(n, byId), ...sizeOf(n) }));
      const gap = 16;
      const free = (px: number, py: number) =>
        !rects.some((r) => px < r.x + r.w + gap && px + w + gap > r.x && py < r.y + r.h + gap && py + h + gap > r.y);
      const stepX = snap(Math.min(w, 400) + 32);
      const stepY = snap(Math.min(h, 400) + 32);
      const candidates: [number, number][] = [];
      for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) candidates.push([dx, dy]);
      // Nearest first; on a tie, prefer to the right, then below.
      candidates.sort(([ax, ay], [bx, by]) => ax * ax + ay * ay - (bx * bx + by * by) || bx - ax || by - ay);
      const spot = candidates.find(([dx, dy]) => free(x + dx * stepX, y + dy * stepY));
      return spot ? { x: x + spot[0] * stepX, y: y + spot[1] * stepY } : { x, y };
    },
    [rf],
  );

  const addNode = useCallback(
    (tool: Tool, opts: { at?: XYPosition; taskId?: string } = {}) => {
      const kind = tool.kind;
      const size = kind === "shape" ? DEFAULT_SIZE[tool.shape ?? "box"] : DEFAULT_SIZE[kind];
      const h = size.h ?? (kind === "task" ? 72 : 40);
      const c = opts.at ?? viewCenter();
      let x = snap(c.x - size.w / 2);
      let y = snap(c.y - h / 2);
      if (!opts.at && kind !== "frame") {
        // Added from the toolbar: use the free spot nearest the middle of the screen.
        ({ x, y } = freeSpot(x, y, size.w, h));
      }
      const data: BoardNodeData =
        kind === "sticky"
          ? { color: "yellow" }
          : kind === "shape"
            ? { shape: tool.shape ?? "box" }
            : kind === "text"
              ? { size: "md" }
              : kind === "frame"
                ? { text: "Frame" }
                : { taskId: opts.taskId };
      const node: BoardNode = {
        id: newId(),
        type: kind,
        position: { x, y },
        width: size.w,
        ...(AUTO_HEIGHT.has(kind) ? {} : { height: size.h }),
        ...(kind === "frame" ? { zIndex: -1 } : {}),
        selected: true,
        data,
      };
      snapshot();
      // Drop any empty text item left behind, then add the new one.
      setNodes((ns) =>
        regroup([...deselectNodes(ns.filter((n) => n.type !== "text" || !!n.data.text?.trim())), node]),
      );
      setEdges(deselectEdges);
      setEditingId(kind === "task" ? null : node.id);
    },
    [viewCenter, freeSpot, snapshot, setNodes, setEdges],
  );

  /** Pasted text from elsewhere becomes sticky notes, one per line. */
  const addStickiesFromText = useCallback(
    (text: string) => {
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, "").trim())
        .filter(Boolean)
        .slice(0, 40);
      if (!lines.length) return;
      const c = viewCenter();
      const cols = Math.min(4, lines.length);
      const rows = Math.ceil(lines.length / cols);
      const gap = 224;
      const block = { w: cols * gap - 32, h: rows * gap - 32 };
      const { x: x0, y: y0 } = freeSpot(snap(c.x - block.w / 2), snap(c.y - block.h / 2), block.w, block.h);
      const created: BoardNode[] = lines.map((line, i) => ({
        id: newId(),
        type: "sticky",
        position: { x: x0 + (i % cols) * gap, y: y0 + Math.floor(i / cols) * gap },
        width: 192,
        height: 192,
        selected: true,
        data: { text: line.slice(0, 5000), color: "yellow" },
      }));
      snapshot();
      setNodes((ns) => regroup([...deselectNodes(ns), ...created]));
      setEdges(deselectEdges);
    },
    [viewCenter, freeSpot, snapshot, setNodes, setEdges],
  );

  // ── Copy / paste / duplicate ──
  const collect = useCallback((): Payload | null => {
    const all = rf.getNodes();
    const ids = new Set(all.filter((n) => n.selected).map((n) => n.id));
    if (!ids.size) return null;
    for (const n of all) if (n.parentId && ids.has(n.parentId)) ids.add(n.id); // a frame brings its contents
    const byId = new Map(all.map((n) => [n.id, n]));
    const picked = all
      .filter((n) => ids.has(n.id))
      .map((n) => (n.parentId && !ids.has(n.parentId) ? { ...withoutParent(n), position: absOf(n, byId) } : n));
    const links = rf.getEdges().filter((e) => ids.has(e.source) && ids.has(e.target));
    const text = picked
      .map((n) => n.data.text?.trim())
      .filter(Boolean)
      .join("\n");
    return { nodes: picked, edges: links, text, pastes: 0 };
  }, [rf]);

  const insert = useCallback(
    (p: Payload, offset: number) => {
      const ids = new Map(p.nodes.map((n) => [n.id, newId()]));
      const created = p.nodes.map((n) => {
        const base: BoardNode = { ...n, id: ids.get(n.id) ?? newId(), selected: true, dragging: false };
        delete base.measured;
        if (n.parentId && ids.has(n.parentId)) return { ...base, parentId: ids.get(n.parentId) };
        return { ...withoutParent(base), position: { x: n.position.x + offset, y: n.position.y + offset } };
      });
      const links: BoardEdge[] = p.edges.map((e) => ({
        ...e,
        id: newId(),
        source: ids.get(e.source) ?? e.source,
        target: ids.get(e.target) ?? e.target,
        selected: false,
      }));
      snapshot();
      setNodes((ns) => regroup([...deselectNodes(ns), ...created]));
      setEdges((es) => [...deselectEdges(es), ...links]);
    },
    [snapshot, setNodes, setEdges],
  );

  const pasteInternal = useCallback(() => {
    if (!clipboard) return;
    clipboard.pastes += 1;
    insert(clipboard, 32 * clipboard.pastes);
  }, [insert]);

  const deleteSelected = useCallback(() => {
    const ns = rf.getNodes().filter((n) => n.selected);
    const es = rf.getEdges().filter((e) => e.selected);
    if (ns.length || es.length) void rf.deleteElements({ nodes: ns, edges: es });
  }, [rf]);

  // ── Editing text ──
  const commitText = useCallback(
    (id: string, text: string) => {
      setEditingId((cur) => (cur === id ? null : cur));
      const node = rf.getNode(id);
      if (!node) return;
      const before = node.data.text ?? "";
      if (node.type === "text" && !text.trim()) {
        // An empty text item would be invisible: remove it.
        if (before.trim()) snapshot();
        else {
          past.current.pop(); // it was just added: adding and removing cancel out
          syncHistory();
        }
        setNodes((ns) => ns.filter((n) => n.id !== id));
        setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
        return;
      }
      if (before === text) return;
      snapshot();
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, text } } : n)));
    },
    [rf, snapshot, syncHistory, setNodes, setEdges],
  );

  const commitLabel = useCallback(
    (edgeId: string, label: string) => {
      setEditingId((cur) => (cur === edgeId ? null : cur));
      const edge = rf.getEdge(edgeId);
      if (!edge || (edge.data?.label ?? "") === label.trim()) return;
      snapshot();
      setEdges((es) => es.map((e) => (e.id === edgeId ? { ...e, data: { ...e.data, label: label.trim() } } : e)));
    },
    [rf, snapshot, setEdges],
  );

  const startEditing = useCallback(
    (id: string) => {
      const node = rf.getNode(id);
      if (node?.type === "task") {
        const task = node.data.taskId ? taskMap.get(node.data.taskId) : undefined;
        if (task) openTask(task);
        return;
      }
      setEditingId(id);
    },
    [rf, taskMap, openTask],
  );

  // ── Selection actions ──
  const patchSelected = useCallback(
    (patch: Partial<BoardNodeData>, only: (n: BoardNode) => boolean) => {
      snapshot();
      setNodes((ns) => ns.map((n) => (n.selected && only(n) ? { ...n, data: { ...n.data, ...patch } } : n)));
    },
    [snapshot, setNodes],
  );

  // ── Tidy up ──
  /** The items Tidy up would move, grouped by the frame they're in. A selected frame means its contents. */
  const tidyGroups = useCallback((all: BoardNode[]) => {
    const sel = all.filter((n) => n.selected);
    const frames = new Set(sel.filter((n) => n.type === "frame").map((n) => n.id));
    const chosen = all.filter((n) => n.type !== "frame" && (n.selected || (n.parentId && frames.has(n.parentId))));
    const groups = new Map<string, BoardNode[]>();
    for (const n of chosen) groups.set(n.parentId ?? "", [...(groups.get(n.parentId ?? "") ?? []), n]);
    return { groups: [...groups].filter(([, g]) => g.length >= 2), frames };
  }, []);

  const tidyUp = useCallback(() => {
    const all = rf.getNodes();
    const allEdges = rf.getEdges();
    const { groups, frames } = tidyGroups(all);
    if (!groups.length) return;
    snapshot();
    const PAD = 48;
    const moved = new Map<string, XYPosition>();
    const resized = new Map<string, { w: number; h: number }>();
    const flowOf = new Map<string, "right" | "down">(); // each moved item's flow direction
    for (const [parent, group] of groups) {
      const ids = new Set(group.map((n) => n.id));
      const box = group.map((n) => ({ ...n.position, ...sizeOf(n) }));
      const left = Math.min(...box.map((b) => b.x));
      const top = Math.min(...box.map((b) => b.y));
      const wide = Math.max(...box.map((b) => b.x + b.w)) - left;
      const tall = Math.max(...box.map((b) => b.y + b.h)) - top;
      const dir = tall > wide * 1.3 ? "down" : "right"; // keep the general shape it already had
      const res = layoutItems(
        group.map((n) => ({ id: n.id, ...sizeOf(n) })),
        allEdges
          .filter((e) => ids.has(e.source) && ids.has(e.target))
          .map((e) => ({ from: e.source, to: e.target, label: e.data?.label })),
        dir,
      );
      for (const n of group) flowOf.set(n.id, dir);
      // Inside a selected frame: start at its corner and fit the frame around the result.
      const fitFrame = parent && frames.has(parent);
      const origin = fitFrame ? { x: PAD, y: PAD } : { x: left, y: top };
      for (const n of group) {
        const p = res.pos.get(n.id)!;
        moved.set(n.id, { x: origin.x + p.x, y: origin.y + p.y });
      }
      if (fitFrame) resized.set(parent, { w: Math.max(320, res.width + PAD * 2), h: Math.max(200, res.height + PAD * 2) });
    }

    const next = all.map((n) => {
      const p = moved.get(n.id);
      if (p) return { ...n, position: p };
      const r = resized.get(n.id);
      if (r) return { ...n, width: r.w, height: r.h };
      return n;
    });
    // Arrows leave and enter on the sides that face each other now.
    const byId = new Map(next.map((n) => [n.id, n]));
    const rect = (n: BoardNode) => ({ ...absOf(n, byId), ...sizeOf(n) });
    setNodes(regroup(next));
    setEdges((es) =>
      es.map((e) => {
        if (!moved.has(e.source) && !moved.has(e.target)) return e;
        const a = byId.get(e.source);
        const b = byId.get(e.target);
        if (!a || !b) return e;
        const dir = flowOf.get(a.id) === flowOf.get(b.id) && a.parentId === b.parentId ? flowOf.get(a.id) : undefined;
        const others = next.filter((n) => n.type !== "frame" && n.id !== a.id && n.id !== b.id).map(rect);
        const s = sidesFor(rect(a), rect(b), dir, others);
        return { ...e, sourceHandle: s.fromSide, targetHandle: s.toSide };
      }),
    );
  }, [rf, tidyGroups, snapshot, setNodes, setEdges]);

  const selNodes = useMemo(() => nodes.filter((n) => n.selected), [nodes]);
  const canTidy = useMemo(() => tidyGroups(nodes).groups.length > 0, [nodes, tidyGroups]);
  const selEdges = useMemo(() => edges.filter((e) => e.selected), [edges]);

  // ── To a note ──
  const [noteItems, setNoteItems] = useState<string[] | null>(null); // null = closed, [] = the whole board
  const shareCopy = useCallback(
    (p: Payload) => {
      const titles = new Map([...taskMap].map(([id, t]) => [id, t.title]));
      rememberCopied({ text: p.text, title, board: boardId, ...toStored(p.nodes, p.edges) }, titles);
    },
    [taskMap, title, boardId],
  );

  // ── Keyboard and clipboard ──
  const keys = useRef({ undo, redo, collect, insert, pasteInternal, addNode, addStickiesFromText, deleteSelected, startEditing, tidyUp, shareCopy, inChat });
  useEffect(() => {
    keys.current = { undo, redo, collect, insert, pasteInternal, addNode, addStickiesFromText, deleteSelected, startEditing, tidyUp, shareCopy, inChat };
  });

  useEffect(() => {
    const busy = (t: EventTarget | null) =>
      keys.current.inChat ||
      (t instanceof HTMLElement &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest("[role=dialog]")));
    let pasteSeen = false;

    const copy = (cut: boolean) => {
      const p = keys.current.collect();
      if (!p) return;
      // Never empty, so a paste can tell this copy apart from other clipboard text.
      if (!p.text) p.text = "Copied from a Taskmate board";
      clipboard = p;
      keys.current.shareCopy(p); // so a note can paste it as a diagram
      navigator.clipboard?.writeText(p.text).catch(() => {});
      if (cut) keys.current.deleteSelected();
    };

    const onKey = (e: KeyboardEvent) => {
      if (busy(e.target)) return;
      const k = e.key.toLowerCase();
      const mod = e.metaKey || e.ctrlKey;
      if (mod) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) keys.current.redo();
          else keys.current.undo();
        } else if (k === "y") {
          e.preventDefault();
          keys.current.redo();
        } else if (k === "d") {
          e.preventDefault();
          const p = keys.current.collect();
          if (p) keys.current.insert(p, 32);
        } else if (k === "a") {
          e.preventDefault();
          setNodes((ns) => ns.map((n) => (n.selected ? n : { ...n, selected: true })));
        } else if (k === "c" || k === "x") {
          copy(k === "x");
        } else if (k === "v") {
          // Normally the paste event below handles it; some browsers skip it outside text fields.
          pasteSeen = false;
          setTimeout(() => {
            if (!pasteSeen) keys.current.pasteInternal();
          }, 120);
        }
        return;
      }
      if (e.altKey) return;
      if (e.key === "Escape") {
        setNodes(deselectNodes);
        setEdges(deselectEdges);
        return;
      }
      if (e.key === "Enter") {
        const selN = rf.getNodes().filter((n) => n.selected);
        const selE = rf.getEdges().filter((x) => x.selected);
        if (selN.length + selE.length === 1) {
          e.preventDefault();
          keys.current.startEditing((selN[0] ?? selE[0]).id);
        }
        return;
      }
      if (k === "t" && e.shiftKey) {
        e.preventDefault();
        keys.current.tidyUp();
        return;
      }
      const tool = TOOL_KEYS[k];
      if (tool && !e.repeat) {
        e.preventDefault();
        if (tool === "task") setPickerOpen(true);
        else keys.current.addNode(tool);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (busy(e.target)) return;
      pasteSeen = true;
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (clipboard && text === clipboard.text) keys.current.pasteInternal();
      else if (text.trim()) keys.current.addStickiesFromText(text);
      else keys.current.pasteInternal();
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  }, [rf, setNodes, setEdges]);

  // ── Viewport: remembered per board, per device ──
  const viewportKey = `taskmate:board-view:${boardId}`;
  const onInit = useCallback(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(viewportKey) ?? "null") as Viewport | null;
      if (saved && Number.isFinite(saved.zoom)) {
        void rf.setViewport(saved);
        return;
      }
    } catch {
      // ignore a broken saved value
    }
    if (start.nodes.length) void rf.fitView({ padding: { top: "96px", bottom: "88px", x: "48px" }, maxZoom: 1 }); // room for the header and toolbar
  }, [rf, viewportKey, start.nodes.length]);

  const api: BoardApi = useMemo(
    () => ({
      editingId,
      startEditing,
      commitText,
      commitLabel,
      snapshot,
      regroupAll: () => setNodes(regroup),
      tasks: taskMap,
      categories: categoryMap,
      toggleTask,
      openTask,
    }),
    [editingId, startEditing, commitText, commitLabel, snapshot, setNodes, taskMap, categoryMap, toggleTask, openTask],
  );

  return (
    <BoardContext.Provider value={api}>
      <div ref={wrapper} className="tm-board @container absolute inset-0">
        <ArrowMarkers />
        <ReactFlow<BoardNode, BoardEdge>
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onConnect={(c: Connection) => {
            if (!c.source || !c.target || c.source === c.target) return;
            snapshot();
            setEdges((es) => [
              ...deselectEdges(es),
              {
                id: newId(),
                type: "flow",
                source: c.source,
                target: c.target,
                sourceHandle: c.sourceHandle ?? null,
                targetHandle: c.targetHandle ?? null,
                data: {},
              },
            ]);
          }}
          isValidConnection={(c) => c.source !== c.target}
          onConnectStart={() => setConnecting(true)}
          onConnectEnd={() => setConnecting(false)}
          className={connecting ? "tm-connecting" : undefined}
          onBeforeDelete={async () => {
            snapshot();
            setEditingId(null);
            return true;
          }}
          onNodeDragStart={() => snapshot()}
          onSelectionDragStart={() => snapshot()}
          onNodeDragStop={() => setNodes(regroup)}
          onSelectionDragStop={() => setNodes(regroup)}
          onNodeDoubleClick={(_, node) => startEditing(node.id)}
          onEdgeDoubleClick={(_, edge) => startEditing(edge.id)}
          onDoubleClick={(e) => {
            if (!(e.target as HTMLElement).classList.contains("react-flow__pane")) return;
            addNode({ kind: "sticky" }, { at: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) });
          }}
          onInit={onInit}
          onMoveEnd={(_, vp) => {
            try {
              localStorage.setItem(viewportKey, JSON.stringify(vp));
            } catch {
              // storage full or blocked: not important
            }
          }}
          connectionMode={ConnectionMode.Loose}
          connectionLineType={ConnectionLineType.SmoothStep}
          connectionLineStyle={{ stroke: "var(--accent)", strokeWidth: 1.6 }}
          connectionRadius={28}
          snapToGrid
          snapGrid={[GRID, GRID]}
          deleteKeyCode={inChat ? null : DELETE_KEYS}
          multiSelectionKeyCode={["Shift", "Meta", "Control"]}
          selectionKeyCode={null}
          selectionOnDrag={!isTouch}
          selectionMode={SelectionMode.Partial}
          panOnDrag={isTouch ? true : [1, 2]}
          panOnScroll={!isTouch}
          zoomOnDoubleClick={false}
          elevateNodesOnSelect={false}
          minZoom={0.1}
          maxZoom={2.5}
          attributionPosition="top-right"
        >
          <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.3} />
          <Controls showInteractive={false} position="bottom-left" className="@max-md:hidden!" />
          <MiniMap<BoardNode>
            pannable
            zoomable
            position="bottom-right"
            className="@max-3xl:hidden!"
            nodeBorderRadius={4}
            nodeColor={(n) =>
              n.type === "frame"
                ? "rgba(161,161,170,0.18)"
                : (BOARD_COLORS[(n.data.color ?? (n.type === "sticky" ? "yellow" : "neutral")) as BoardColor]?.hex ?? "#a1a1aa")
            }
          />

          <Panel position="top-left" className="m-2! md:m-3!">
            <BoardHeader
              boardId={boardId}
              title={title}
              save={save}
              onNote={() => setNoteItems([])}
            />
          </Panel>

          <Panel position="top-center" className="mt-16! w-max max-w-[calc(100%-16px)] @7xl:mt-3!">
            <div className="flex flex-col items-center gap-2">
              <SaveProblem save={save} noun="board" listHref="/plan" listLabel="All boards" />
              <SelectionBar
                nodes={selNodes}
                edges={selEdges}
                onColor={(c) => patchSelected({ color: c }, (n) => n.type !== "text" && n.type !== "task")}
                onShape={(s: ShapeKind) => patchSelected({ shape: s }, (n) => n.type === "shape")}
                onTextSize={(s: TextSize) => patchSelected({ size: s }, (n) => n.type === "text")}
                onEdit={() => {
                  const one = selNodes[0] ?? selEdges[0];
                  if (one) startEditing(one.id);
                }}
                onDashed={() => {
                  snapshot();
                  const all = selEdges.every((e) => e.data?.dashed);
                  setEdges((es) => es.map((e) => (e.selected ? { ...e, data: { ...e.data, dashed: !all } } : e)));
                }}
                onDuplicate={() => {
                  const p = collect();
                  if (p) insert(p, 32);
                }}
                onDelete={deleteSelected}
                onToTasks={toTasks}
                onNote={() => setNoteItems(selNodes.map((n) => n.id))}
                onTidy={canTidy ? tidyUp : undefined}
              />
            </div>
          </Panel>

          <Panel position="bottom-center" className="mb-3! w-max max-w-[calc(100%-16px)]">
            <Toolbar
              onAdd={(tool) => addNode(tool)}
              onPickTask={() => setPickerOpen(true)}
              onUndo={undo}
              onRedo={redo}
              canUndo={history.undo > 0}
              canRedo={history.redo > 0}
            />
          </Panel>
        </ReactFlow>

        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
            <div className="max-w-sm text-center">
              <p className="text-[15px] font-medium text-muted-foreground">An empty board</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-subtle-foreground">
                {isTouch
                  ? "Pick a tool below to add a sticky note, box or text."
                  : "Double-click anywhere for a sticky note, pick a tool below, or paste a list to turn each line into a note."}
              </p>
            </div>
          </div>
        )}
      </div>

      <AddToNote
        open={noteItems !== null}
        onOpenChange={(o) => !o && setNoteItems(null)}
        boardId={boardId}
        items={noteItems ?? []}
        beforeAdd={save.flushNow}
      />
      <TaskPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        tasks={tasks}
        categories={categoryMap}
        onPick={(task) => {
          setPickerOpen(false);
          addNode({ kind: "task" }, { taskId: task.id });
        }}
      />
    </BoardContext.Provider>
  );
}

// ── Header: back, title, save status ─────────────

type Save = ReturnType<typeof useBoardSave>;

function BoardHeader({
  boardId,
  title,
  save,
  onNote,
}: {
  boardId: string;
  title: string;
  save: Save;
  onNote: () => void;
}) {
  const [value, setValue] = useState(title);
  const [savedTitle, setSavedTitle] = useState(title);
  // Renamed somewhere else (by the assistant, say): show the new name.
  const [given, setGiven] = useState(title);
  if (given !== title) {
    setGiven(title);
    setSavedTitle(title);
    setValue(title);
  }

  function commit() {
    const next = value.trim();
    if (!next || next === savedTitle) return setValue(savedTitle);
    setSavedTitle(next);
    void renameBoardAction(boardId, next).then((r) => {
      if (!r.ok) {
        setSavedTitle(savedTitle);
        setValue(savedTitle);
      }
    });
  }

  return (
    <div className="flex items-center gap-1 rounded-xl border border-border bg-card/95 p-1 shadow-card backdrop-blur">
      <Link
        href="/plan"
        aria-label="All boards"
        title="All boards"
        className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
      </Link>
      <input
        value={value}
        maxLength={80}
        aria-label="Board title"
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setValue(savedTitle);
            e.currentTarget.blur();
          }
        }}
        size={Math.min(28, Math.max(8, value.length + 1))}
        className="h-8 min-w-0 rounded-md bg-transparent px-1.5 text-[14.5px] font-semibold outline-none hover:bg-muted focus:bg-muted @max-lg:max-w-[38cqw]"
      />
      <SaveStatus save={save} />
      <span className="mx-1.5 h-5 w-px bg-border" />
      <AskAI title="Ask the assistant about this board, or to change it" labelClass="@max-lg:hidden" />
      <button
        type="button"
        onClick={onNote}
        title="Add this board to a note as a diagram"
        className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <NotebookPen className="size-4" />
        <span className="@max-lg:hidden">Add to note</span>
      </button>
    </div>
  );
}
