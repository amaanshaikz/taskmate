import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import {
  DEFAULT_SIZE,
  newId,
  type BoardColor,
  type ShapeKind,
  type StoredEdge,
  type StoredNode,
} from "@/lib/board";
import { layoutItems, sidesFor, type LayoutDirection } from "@/lib/board-layout";
import { changeBoard, createBoard, loadBoard, type DrawingRecord } from "@/lib/board-store";
import type { DrawingPreview } from "@/lib/types";
import { findBoardId } from "./boards";

// The AI's drawing tool. The model only says WHAT to draw (items and arrows);
// this file decides WHERE: it lays the drawing out, puts it in a new frame next to
// what's already on the board, and never moves or changes anything that was there.

export const DRAW_KINDS = ["note", "box", "rounded", "decision", "circle", "text", "task"] as const;
export type DrawKind = (typeof DRAW_KINDS)[number];

export type DrawInput = {
  board?: string;
  new_board_title?: string;
  title: string;
  direction?: LayoutDirection;
  items: { key: string; kind?: DrawKind; text?: string; color?: BoardColor; task_id?: string }[];
  links?: { from: string; to: string; label?: string; dashed?: boolean }[];
};

const PAD = 48; // space between the frame's edge and the drawing
const GAP_FROM_CONTENT = 160; // space between the new frame and what's already there

const SHAPE_OF: Partial<Record<DrawKind, ShapeKind>> = {
  box: "box",
  rounded: "rounded",
  decision: "diamond",
  circle: "circle",
};

/** Size an item will take; boxes grow a little for longer text. */
function sizeFor(kind: DrawKind, text: string) {
  const lines = (chars: number) => Math.max(1, Math.ceil(text.length / chars));
  switch (kind) {
    case "note":
      return { w: 192, h: text.length > 110 ? 240 : 192 };
    case "box":
    case "rounded":
      return { w: 192, h: Math.max(96, 32 + lines(20) * 20) };
    case "decision":
      return { w: text.length > 40 ? 192 : 160, h: text.length > 40 ? 192 : 160 };
    case "circle":
      return { w: 144, h: 144 };
    case "text":
      return { w: 240, h: 16 + lines(20) * 28 };
    case "task":
      return { w: DEFAULT_SIZE.task.w, h: 72 };
  }
}

/** Checks the model's input. Errors are written for the model, so it can fix them. */
async function checkInput(sb: Supabase, input: DrawInput) {
  const keys = new Set<string>();
  for (const it of input.items) {
    if (keys.has(it.key)) throw new Error(`Two items use the key "${it.key}". Give every item its own key.`);
    keys.add(it.key);
    const kind = it.kind ?? "note";
    if (kind === "task" && !it.task_id) {
      throw new Error(`Item "${it.key}" is a task card but has no task_id. Use list_tasks to get the id.`);
    }
    if (kind !== "task" && !it.text?.trim()) throw new Error(`Item "${it.key}" has no text.`);
  }
  for (const l of input.links ?? []) {
    if (!keys.has(l.from) || !keys.has(l.to)) {
      throw new Error(`An arrow goes from "${l.from}" to "${l.to}", but there's no item with that key.`);
    }
  }
  const taskIds = [...new Set(input.items.flatMap((i) => (i.kind === "task" && i.task_id ? [i.task_id] : [])))];
  const titles = new Map<string, string>();
  if (taskIds.length) {
    const { data } = await sb.from("tasks").select("id,title").in("id", taskIds);
    for (const t of data ?? []) titles.set(t.id, t.title);
    const missing = taskIds.filter((id) => !titles.has(id));
    if (missing.length) throw new Error(`No task with id ${missing[0]}. Use list_tasks to find the right id.`);
  }
  return titles;
}

/** Where a new frame goes: to the right of everything already on the board. */
function placement(existing: StoredNode[]) {
  if (!existing.length) return { x: 0, y: 0 };
  const byId = new Map(existing.map((n) => [n.id, n]));
  let maxX = -Infinity,
    minY = Infinity;
  for (const n of existing) {
    const p = n.parent ? byId.get(n.parent) : undefined;
    const x = n.x + (p?.x ?? 0);
    const y = n.y + (p?.y ?? 0);
    const d = n.kind === "shape" ? DEFAULT_SIZE[n.shape ?? "box"] : DEFAULT_SIZE[n.kind];
    maxX = Math.max(maxX, x + (n.w ?? d.w));
    minY = Math.min(minY, y);
  }
  const snap = (v: number) => Math.round(v / 16) * 16;
  return { x: snap(maxX + GAP_FROM_CONTENT), y: snap(minY) };
}

/** Builds the frame, its items and the arrows, placed beside `existing`. */
function buildDrawing(input: DrawInput, existing: StoredNode[]) {
  const ids = new Map(input.items.map((it) => [it.key, newId()]));
  const items = input.items.map((it) => {
    const kind = it.kind ?? "note";
    return { ...it, kind, id: ids.get(it.key)!, ...sizeFor(kind, it.text?.trim() ?? "") };
  });
  const links = (input.links ?? []).filter((l) => l.from !== l.to);
  const laid = layoutItems(
    items.map((i) => ({ id: i.id, w: i.w, h: i.h })),
    links.map((l) => ({ from: ids.get(l.from)!, to: ids.get(l.to)!, label: l.label })),
    input.direction ?? "right",
  );

  const at = placement(existing);
  const frame: StoredNode = {
    id: newId(),
    kind: "frame",
    x: at.x,
    y: at.y,
    w: Math.max(320, laid.width + PAD * 2),
    h: Math.max(200, laid.height + PAD * 2),
    text: input.title.trim().slice(0, 80),
  };

  const rel = new Map(items.map((i) => {
    const p = laid.pos.get(i.id)!;
    return [i.id, { x: p.x + PAD, y: p.y + PAD, w: i.w, h: i.h }];
  }));

  const children: StoredNode[] = items.map((i) => {
    const r = rel.get(i.id)!;
    const base = { id: i.id, x: r.x, y: r.y, parent: frame.id };
    const text = i.text?.trim().slice(0, 500);
    switch (i.kind) {
      case "note":
        return { ...base, kind: "sticky", w: r.w, h: r.h, text, ...(i.color ? { color: i.color } : {}) };
      case "text":
        return { ...base, kind: "text", w: r.w, text, size: "md" };
      case "task":
        return { ...base, kind: "task", w: r.w, taskId: i.task_id };
      default:
        return {
          ...base,
          kind: "shape",
          shape: SHAPE_OF[i.kind]!,
          w: r.w,
          h: r.h,
          text,
          ...(i.color ? { color: i.color } : {}),
        };
    }
  });

  const edges: StoredEdge[] = links.map((l) => {
    const from = ids.get(l.from)!;
    const to = ids.get(l.to)!;
    return {
      id: newId(),
      from,
      to,
      ...sidesFor(rel.get(from)!, rel.get(to)!, input.direction ?? "right"),
      ...(l.label?.trim() ? { label: l.label.trim().slice(0, 60) } : {}),
      ...(l.dashed ? { dashed: true } : {}),
    };
  });

  // A small picture of the drawing for the approval card.
  const point = (r: { x: number; y: number; w: number; h: number }, side: string) =>
    side === "r" ? [r.x + r.w, r.y + r.h / 2] : side === "l" ? [r.x, r.y + r.h / 2] : side === "b" ? [r.x + r.w / 2, r.y + r.h] : [r.x + r.w / 2, r.y];
  const preview: DrawingPreview = {
    w: frame.w!,
    h: frame.h!,
    boxes: children.map((c) => {
      const r = rel.get(c.id)!;
      return [r.x, r.y, r.w, r.h, c.kind === "shape" ? (c.shape ?? "box") : c.kind, c.color ?? null];
    }),
    lines: edges.flatMap((e): [number, number, number, number][] => {
      const [x1, y1] = point(rel.get(e.from)!, e.fromSide!);
      const [x2, y2] = point(rel.get(e.to)!, e.toSide!);
      if (e.fromSide !== e.toSide) return [[x1, y1, x2, y2]];
      // A loop back: up (or left) out of the box, across, and back in.
      const out = 28;
      if (e.fromSide === "t") {
        const y = Math.min(y1, y2) - out;
        return [[x1, y1, x1, y], [x1, y, x2, y], [x2, y, x2, y2]];
      }
      const x = Math.min(x1, x2) - out;
      return [[x1, y1, x, y1], [x, y1, x, y2], [x, y2, x2, y2]];
    }),
  };

  return { frame, children, edges, preview };
}

function counts(input: DrawInput) {
  const n = (k: DrawKind[]) => input.items.filter((i) => k.includes(i.kind ?? "note")).length;
  const parts: [number, string, string][] = [
    [n(["note"]), "note", "notes"],
    [n(["box", "rounded", "circle"]), "box", "boxes"],
    [n(["decision"]), "decision", "decisions"],
    [n(["text"]), "label", "labels"],
    [n(["task"]), "task card", "task cards"],
    [input.links?.length ?? 0, "arrow", "arrows"],
  ];
  return parts
    .filter(([c]) => c > 0)
    .map(([c, one, many]) => `${c} ${c === 1 ? one : many}`)
    .join(", ");
}

async function target(sb: Supabase, input: DrawInput) {
  if (input.board?.trim()) {
    const found = await findBoardId(sb, input.board);
    if (!found) throw new Error(`No board matching "${input.board}". Use list_boards, or leave board out to make a new one.`);
    return { id: found.id, title: found.title };
  }
  return { id: null, title: (input.new_board_title ?? input.title).trim().slice(0, 80) };
}

/** For the approval card. */
export async function previewDrawing(sb: Supabase, input: DrawInput) {
  const titles = await checkInput(sb, input);
  const t = await target(sb, input);
  const existing = t.id ? ((await loadBoard(sb, t.id))?.nodes ?? []) : [];
  const { preview } = buildDrawing(input, existing);
  const names = input.items.map((i) => (i.kind === "task" ? titles.get(i.task_id!) : i.text?.trim()) ?? "");
  const list = names.join(" · ");
  return {
    verb: "Draw on board",
    title: input.title.trim(),
    lines: [
      { label: "Board", to: t.id ? t.title : `${t.title} (new board)` },
      { label: "Adds", to: `${counts(input)}, in a new frame` },
      { label: "Items", to: list.length > 240 ? list.slice(0, 239) + "…" : list },
    ],
    drawing: preview,
  };
}

/** After approval: draws it and returns what to record for undo. */
export async function drawOnBoard(sb: Supabase, input: DrawInput) {
  await checkInput(sb, input);
  const t = await target(sb, input);
  let built!: ReturnType<typeof buildDrawing>;
  let boardId: string;
  let boardTitle: string;
  if (t.id) {
    // Laid out against the board as it is now, not as it was when the card was shown.
    const saved = await changeBoard(sb, t.id, (b) => {
      built = buildDrawing(input, b.nodes);
      return { nodes: [built.frame, ...b.nodes, ...built.children], edges: [...b.edges, ...built.edges] };
    });
    boardId = saved.id;
    boardTitle = saved.title;
  } else {
    built = buildDrawing(input, []);
    const created = await createBoard(sb, t.title, [built.frame, ...built.children], built.edges);
    boardId = created.id;
    boardTitle = created.title;
  }
  const record: DrawingRecord = {
    board_id: boardId,
    node_ids: [built.frame.id, ...built.children.map((c) => c.id)],
    edge_ids: built.edges.map((e) => e.id),
    created_board: !t.id,
  };
  return { boardId, boardTitle, record, frameTitle: built.frame.text ?? "" };
}
