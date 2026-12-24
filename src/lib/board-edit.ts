// Changes to what's already on a board (or in a note's diagram), as the AI asks for them.
// It says what to change; this file decides where things go, keeps frames around their
// contents, and lists the changes for the approval card. No database access here.

import {
  BOARD_COLORS,
  DEFAULT_SIZE,
  newId,
  sanitize,
  type BoardColor,
  type ShapeKind,
  type StoredEdge,
  type StoredNode,
} from "@/lib/board";
import { layoutItems, sidesFor, type LayoutDirection } from "@/lib/board-layout";
import { diagramRects, type DiffLine } from "@/lib/note";

export const DRAW_KINDS = ["note", "box", "rounded", "decision", "circle", "text", "task"] as const;
export type DrawKind = (typeof DRAW_KINDS)[number];

const SHAPE_OF: Partial<Record<DrawKind, ShapeKind>> = { box: "box", rounded: "rounded", decision: "diamond", circle: "circle" };

/** Size an item will take; boxes grow a little for longer text. */
export function sizeFor(kind: DrawKind, text: string) {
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

/** A stored item of this kind, without a position. */
export function storedItem(kind: DrawKind, text: string | undefined, color?: BoardColor, taskId?: string) {
  const { w, h } = sizeFor(kind, text ?? "");
  switch (kind) {
    case "note":
      return { kind: "sticky" as const, w, h, text, ...(color ? { color } : {}) };
    case "text":
      return { kind: "text" as const, w, text, size: "md" as const };
    case "task":
      return { kind: "task" as const, w, taskId };
    default:
      return { kind: "shape" as const, shape: SHAPE_OF[kind]!, w, h, text, ...(color ? { color } : {}) };
  }
}

export type Place = { side: "right" | "left" | "above" | "below"; of: string };

export type BoardEdit = {
  title?: string;
  add?: { key: string; kind?: DrawKind | "frame"; text?: string; color?: BoardColor; task_id?: string; frame?: string; place?: Place }[];
  update?: {
    id: string;
    text?: string;
    color?: BoardColor;
    kind?: Exclude<DrawKind, "text" | "task">;
    frame?: string;
    place?: Place;
  }[];
  delete?: string[];
  connect?: { from: string; to: string; label?: string; dashed?: boolean }[];
  disconnect?: { from: string; to: string }[];
  tidy?: boolean;
};

type Items = { nodes: StoredNode[]; edges: StoredEdge[] };
type Rect = { x: number; y: number; w: number; h: number };

const PAD = 48; // between a frame's edge and its contents
const GAP = 32;
const snap = (v: number) => Math.round(v / 16) * 16;
const overlap = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
function boundsOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

const KIND_NAME = { sticky: "note", text: "text", frame: "frame", task: "task card", shape: "box" } as const;
const SHAPE_NAME = { box: "box", rounded: "rounded box", diamond: "decision", circle: "circle" } as const;
const DRAW_OF = { box: "box", rounded: "rounded", diamond: "decision", circle: "circle" } as const;
const drawKindOf = (n: StoredNode) => (n.kind === "sticky" ? "note" : n.kind === "shape" ? DRAW_OF[n.shape ?? "box"] : null);
const colorName = (c: BoardColor) => BOARD_COLORS[c].label.toLowerCase();
const kindName = (n: StoredNode) => (n.kind === "shape" ? SHAPE_NAME[n.shape ?? "box"] : KIND_NAME[n.kind]);

/**
 * Applies `edit`. Errors are written for the model, so it can fix them.
 * @param taskTitles titles of the task cards on the board and of any being added
 */
export function editItems(before: Items, edit: BoardEdit, taskTitles: Map<string, string>) {
  const nodes = new Map(before.nodes.map((n) => [n.id, { ...n }]));
  let edges = before.edges.map((e) => ({ ...e }));
  const diff: DiffLine[] = [];
  const keys = new Map<string, string>(); // keys of added items → their ids

  const clean = (ref: string) => ref.trim().replace(/^#/, "");
  const known = (ref: string) => {
    const id = keys.get(clean(ref)) ?? clean(ref);
    if (!nodes.has(id)) throw new Error(`There's no item "${ref}" on this board. Use the ids after # in its outline (read_board shows the latest).`);
    return id;
  };
  const removed = new Set((edit.delete ?? []).map(known));
  const idOf = (ref: string) => {
    const id = known(ref);
    if (removed.has(id)) throw new Error(`"${ref}" is being deleted, so nothing else can be done with it. Leave it out of one or the other.`);
    return id;
  };
  const frameOf = (ref: string) => {
    const id = idOf(ref);
    if (nodes.get(id)!.kind !== "frame") throw new Error(`"${ref}" isn't a frame.`);
    return id;
  };
  const quote = (n: StoredNode) => {
    const text = (n.kind === "task" ? (taskTitles.get(n.taskId ?? "") ?? n.text ?? "deleted task") : (n.text ?? "")).replace(/\s+/g, " ").trim();
    return text ? `“${text}”` : `an empty ${kindName(n)}`;
  };
  const describe = (n: StoredNode) => (quote(n).startsWith("“") ? `${kindName(n)} ${quote(n)}` : quote(n));
  const arrow = (e: StoredEdge) =>
    `arrow ${quote(nodes.get(e.from)!)} → ${quote(nodes.get(e.to)!)}${e.label ? `, labelled “${e.label}”` : ""}${e.dashed ? ", dashed" : ""}`;

  // ── New items get their ids first, so everything else can refer to them ──
  for (const a of edit.add ?? []) {
    const key = clean(a.key);
    if (keys.has(key) || nodes.has(key)) throw new Error(`The key "${a.key}" is already used. Give every new item its own key.`);
    const kind = a.kind ?? "note";
    if (kind === "task" ? !a.task_id : !a.text?.trim()) {
      throw new Error(kind === "task" ? `Item "${a.key}" is a task card but has no task_id. Use list_tasks to get it.` : `Item "${a.key}" has no text.`);
    }
    const id = newId();
    const text = a.text?.trim().slice(0, kind === "frame" ? 80 : 500);
    const item = kind === "frame" ? { kind: "frame" as const, w: 320, h: 200, text, ...(a.color ? { color: a.color } : {}) } : storedItem(kind, text, a.color, a.task_id);
    keys.set(key, id);
    nodes.set(id, { id, x: 0, y: 0, ...item });
  }
  const added = new Set(keys.values());

  const touched = new Set<string>(); // groups this edit changes: frame ids, or "" for items in no frame
  // ── Where things should go: worked out below, once everything else is known ──
  const waiting = new Map<string, { parent?: string; place?: Place }>();
  for (const a of edit.add ?? []) {
    const id = keys.get(clean(a.key))!;
    if (a.kind === "frame") continue;
    waiting.set(id, { parent: a.frame ? frameOf(a.frame) : undefined, place: a.place });
  }

  // ── Changes to existing items ──
  for (const u of edit.update ?? []) {
    const id = idOf(u.id);
    const n = nodes.get(id)!;
    const was = { ...n };
    if (u.text !== undefined && u.text.trim() !== (n.text ?? "").trim()) {
      if (n.kind === "task") throw new Error(`${quote(n)} is a task card: change the task itself with update_task.`);
      if (!u.text.trim()) throw new Error(`To remove ${quote(n)}, put it in delete.`);
      n.text = u.text.trim().slice(0, 5000);
    }
    const kind = drawKindOf(n);
    if (u.kind && u.kind !== kind) {
      if (!kind) throw new Error(`The ${describe(n)} can't become a ${u.kind}. Delete it and add a new item instead.`);
      const next = storedItem(u.kind, n.text, n.color);
      const { w, h } = sizeFor(u.kind, n.text ?? "");
      // Stays centered where it was, so its arrows stay straight.
      const old = diagramRects([was]).get(id)!;
      delete n.shape;
      Object.assign(n, next, { x: Math.round(n.x + (old.w - w) / 2), y: Math.round(n.y + (old.h - h) / 2) });
      touched.add(n.parent ?? "");
    } else if (n.text !== was.text && kind) {
      const need = sizeFor(kind, n.text ?? "");
      touched.add(n.parent ?? "");
      n.h = Math.max(n.h ?? 0, need.h);
      n.w = Math.max(n.w ?? 0, need.w);
    }
    if (n.text !== was.text || kindName(n) !== kindName(was)) diff.push({ type: "del", text: describe(was) }, { type: "add", text: describe(n) });
    // Text and task cards have no color.
    const current = n.color ?? (n.kind === "sticky" ? "yellow" : "neutral");
    if (u.color && u.color !== current && n.kind !== "text" && n.kind !== "task") {
      n.color = u.color;
      diff.push({ type: "add", text: `${quote(n)}: ${colorName(u.color)}` });
    }
    const out = u.frame?.trim().toLowerCase() === "none";
    const parent = u.frame && !out ? frameOf(u.frame) : undefined;
    if (n.kind === "frame" ? u.place : (out && n.parent) || (parent && parent !== n.parent) || u.place) {
      if (parent === id) throw new Error("A frame can't go inside itself.");
      waiting.set(id, { parent: out ? "" : parent, place: u.place });
      const where = u.place ? `${{ right: "right of", left: "left of", above: "above", below: "below" }[u.place.side]} ${quote(nodes.get(idOf(u.place.of))!)}` : "";
      const to = out ? `out of ${quote(nodes.get(n.parent ?? "") ?? n)}` : parent && parent !== n.parent ? `into ${quote(nodes.get(parent)!)}` : "";
      diff.push({ type: "add", text: `${quote(n)}: moved ${[to, where].filter(Boolean).join(", ")}` });
    }
  }

  // ── Arrows ──
  for (const c of edit.disconnect ?? []) {
    const [from, to] = [known(c.from), known(c.to)];
    const gone = edges.filter((e) => e.from === from && e.to === to);
    if (!gone.length) throw new Error(`There's no arrow from ${quote(nodes.get(from)!)} to ${quote(nodes.get(to)!)}.`);
    for (const e of gone) diff.push({ type: "del", text: arrow(e) });
    edges = edges.filter((e) => !gone.includes(e));
  }
  for (const id of removed) {
    for (const e of edges) if (e.from === id || (e.to === id && !removed.has(e.from))) diff.push({ type: "del", text: arrow(e) });
    const n = nodes.get(id)!;
    const inside = [...nodes.values()].filter((c) => c.parent === id && !removed.has(c.id));
    diff.push({ type: "del", text: describe(n) + (inside.length ? " (what's inside it stays)" : "") });
  }
  edges = edges.filter((e) => !removed.has(e.from) && !removed.has(e.to));
  for (const id of removed) {
    const frame = nodes.get(id)!;
    touched.add(frame.parent ?? "");
    for (const c of nodes.values()) {
      if (c.parent !== id) continue;
      c.x += frame.x;
      c.y += frame.y;
      delete c.parent;
    }
    nodes.delete(id);
  }
  for (const id of added) {
    const n = nodes.get(id)!;
    const parent = waiting.get(id)?.parent;
    const into = parent ? `, in ${quote(nodes.get(parent)!)}` : "";
    diff.push({ type: "add", text: `${describe(n)}${n.color ? `, ${colorName(n.color)}` : ""}${into}` });
  }
  const newEdges = new Set<string>();
  for (const c of edit.connect ?? []) {
    const [from, to] = [idOf(c.from), idOf(c.to)];
    if (from === to) throw new Error("An arrow can't go from an item to itself.");
    const label = c.label?.trim().slice(0, 60);
    const old = edges.find((e) => e.from === from && e.to === to);
    if (old) {
      const was = arrow(old);
      if (c.label !== undefined) old.label = label || undefined;
      if (c.dashed !== undefined) old.dashed = c.dashed || undefined;
      if (arrow(old) !== was) diff.push({ type: "del", text: was }, { type: "add", text: arrow(old) });
      continue;
    }
    const e: StoredEdge = { id: newId(), from, to, ...(label ? { label } : {}), ...(c.dashed ? { dashed: true } : {}) };
    edges.push(e);
    newEdges.add(e.id);
    diff.push({ type: "add", text: arrow(e) });
  }

  // ── Positions ──
  const moved = new Set<string>();
  const flow = new Map<string, LayoutDirection>(); // items laid out as a flow, and which way it runs
  const rects = () => diagramRects([...nodes.values()]);
  /** Puts an item at a spot on the canvas, inside `parent` if given. */
  const put = (id: string, at: { x: number; y: number }, parent?: string) => {
    const n = nodes.get(id)!;
    const f = parent ? nodes.get(parent)! : undefined;
    n.x = snap(at.x - (f?.x ?? 0));
    n.y = snap(at.y - (f?.y ?? 0));
    if (parent) n.parent = parent;
    else delete n.parent;
    moved.add(id);
    touched.add(parent ?? "");
  };
  const group = (parent: string) => [...nodes.values()].filter((n) => n.kind !== "frame" && (n.parent ?? "") === parent && !waiting.has(n.id));
  /** What an item in `parent` must not cover: its neighbours, or, outside frames, everything else. */
  const obstacles = (parent: string | undefined, r = rects()) =>
    [...nodes.values()].filter((n) => !waiting.has(n.id) && !newFrames.has(n.id) && (n.parent ?? "") === (parent ?? "")).map((n) => r.get(n.id)!);

  const newFrames = new Set([...added].filter((id) => nodes.get(id)!.kind === "frame"));

  /** The free spot nearest `want`, without crossing to the wrong side of what it's placed beside. */
  const spotNear = (want: Rect, side: Place["side"], blocks: Rect[]) => {
    const across = side === "right" || side === "left";
    let best = want;
    let bestCost = Infinity;
    for (let i = -24; i <= 24; i++) {
      for (let j = 0; j <= 24; j++) {
        const out = (side === "right" || side === "below" ? j : -j) * GAP;
        const r = { ...want, x: want.x + (across ? out : i * GAP), y: want.y + (across ? i * GAP : out) };
        const cost = Math.abs(i) + j * 1.5 + (i < 0 ? 0.5 : 0);
        if (cost >= bestCost || blocks.some((b) => overlap(r, b, GAP - 1))) continue;
        best = r;
        bestCost = cost;
      }
    }
    return best;
  };

  const placeBeside = (id: string, place: Place, parent: string | undefined, linked: boolean) => {
    const r = rects();
    const of = r.get(idOf(place.of))!;
    const me = r.get(id)!;
    const gap = linked ? 88 : GAP;
    const want = {
      ...me,
      x: snap(place.side === "right" ? of.x + of.w + gap : place.side === "left" ? of.x - me.w - gap : of.x + (of.w - me.w) / 2),
      y: snap(place.side === "below" ? of.y + of.h + gap : place.side === "above" ? of.y - me.h - gap : of.y + (of.h - me.h) / 2),
    };
    put(id, spotNear(want, place.side, obstacles(parent, r)), parent);
  };

  // First whatever goes beside something that's already in place: as asked, or next to what it's joined to.
  const anchorOf = (id: string): { place: Place; linked: boolean } | undefined => {
    const w = waiting.get(id)!;
    const settled = (x: string) => !waiting.has(x) && !newFrames.has(x);
    if (w.place) {
      const of = idOf(w.place.of);
      if (of === id) throw new Error("An item can't be placed beside itself.");
      return settled(of) ? { place: w.place, linked: edges.some((e) => (e.from === of && e.to === id) || (e.from === id && e.to === of)) } : undefined;
    }
    if (!added.has(id)) return undefined;
    const near = (x: string) => settled(x) && nodes.get(x)!.kind !== "frame" && (!w.parent || nodes.get(x)!.parent === w.parent);
    const from = edges.find((e) => e.to === id && near(e.from));
    if (from) return { place: { side: "right", of: from.from }, linked: true };
    const to = edges.find((e) => e.from === id && near(e.to));
    return to && { place: { side: "left", of: to.to }, linked: true };
  };
  for (let again = true; again; ) {
    again = false;
    for (const [id, w] of [...waiting]) {
      if (w.parent && newFrames.has(w.parent)) continue;
      const anchor = anchorOf(id);
      if (!anchor) continue;
      const besideParent = nodes.get(idOf(anchor.place.of))!.parent;
      const isFrame = nodes.get(id)!.kind === "frame";
      placeBeside(id, anchor.place, isFrame || w.parent === "" ? undefined : (w.parent ?? besideParent), anchor.linked);
      waiting.delete(id);
      again = true;
    }
  }

  // New frames: around their items where they are, if nothing else is in the way; otherwise laid out beside the board.
  const outside = () => {
    const all = obstacles(undefined);
    if (!all.length) return { x: 0, y: 0 };
    const b = boundsOf(all);
    return { x: snap(b.x + b.w + 160), y: snap(b.y) };
  };
  for (const id of newFrames) {
    const inside = [...waiting].filter(([, w]) => w.parent === id).map(([c]) => c);
    const f = nodes.get(id)!;
    const r = rects();
    if (inside.length && inside.every((c) => !added.has(c))) {
      const b = boundsOf(inside.map((c) => r.get(c)!));
      const around = { x: snap(b.x - PAD), y: snap(b.y - PAD), w: snap(b.w + PAD * 2), h: snap(b.h + PAD * 2) };
      const others = [...nodes.values()].filter((n) => !n.parent && !inside.includes(n.id) && !newFrames.has(n.id));
      if (inside.every((c) => !nodes.get(c)!.parent) && !others.some((n) => overlap(around, r.get(n.id)!))) {
        Object.assign(f, around);
        for (const c of inside) {
          put(c, r.get(c)!, id);
          waiting.delete(c);
        }
        newFrames.delete(id);
        touched.delete(id);
        continue;
      }
    }
    Object.assign(f, outside());
    newFrames.delete(id);
    touched.add(id);
  }

  /** Lays items out as one neat block whose top-left corner is at `at`. */
  const layBlock = (ids: string[], at: { x: number; y: number }, parent?: string) => {
    const r = rects();
    const set = new Set(ids);
    const links = edges.filter((e) => set.has(e.from) && set.has(e.to));
    // Keep the general shape it already had.
    const old = ids.filter((i) => !added.has(i));
    const now = boundsOf((old.length ? old : ids).map((i) => r.get(i)!));
    const dir: LayoutDirection = old.length > 1 && now.h > now.w * 1.3 ? "down" : "right";
    const laid = layoutItems(ids.map((i) => ({ id: i, w: r.get(i)!.w, h: r.get(i)!.h })), links, dir);
    for (const i of ids) {
      const p = laid.pos.get(i)!;
      put(i, { x: at.x + p.x, y: at.y + p.y }, parent);
      if (links.length) flow.set(i, dir);
    }
    return laid;
  };

  // Everything still waiting goes in as a block: below what's in its frame, or beside the board.
  for (const parent of new Set([...waiting.values()].map((w) => w.parent ?? ""))) {
    const ids = [...waiting].filter(([, w]) => (w.parent ?? "") === parent).map(([id]) => id);
    const r = rects();
    const f = parent ? nodes.get(parent) : undefined;
    const kept = group(parent).map((n) => r.get(n.id)!);
    const at = f ? { x: f.x + PAD, y: kept.length ? snap(boundsOf(kept).y + boundsOf(kept).h + GAP) : f.y + PAD } : outside();
    layBlock(ids, at, parent || undefined);
    for (const id of ids) waiting.delete(id);
  }

  /** Makes a frame fit its contents, moving what's right of or below it along if it would be covered. */
  const fitFrame = (id: string, exact: boolean) => {
    const f = nodes.get(id);
    const kids = group(id);
    if (!f || !kids.length) return;
    // Something went in left of or above the first item: move everything along to make room.
    const left = Math.min(...kids.map((k) => k.x));
    const top = Math.min(...kids.map((k) => k.y));
    for (const k of kids) {
      if (left < 0) k.x += snap(PAD - left);
      if (top < 0) k.y += snap(PAD - top);
      if (left < 0 || top < 0) moved.add(k.id);
    }
    const r = rects();
    const b = boundsOf(kids.map((k) => r.get(k.id)!));
    const was = r.get(id)!;
    const w = Math.max(exact ? 320 : was.w, snap(b.x + b.w - f.x + PAD));
    const h = Math.max(exact ? 200 : was.h, snap(b.y + b.h - f.y + PAD));
    f.w = w;
    f.h = h;
    const now = { ...was, w, h };
    const others = [...nodes.values()].filter((n) => !n.parent && n.id !== id);
    if (!others.some((n) => overlap(now, r.get(n.id)!) && !overlap(was, r.get(n.id)!))) return;
    for (const n of others) {
      if (n.x >= was.x + was.w) n.x += Math.max(0, w - was.w);
      else if (n.y >= was.y + was.h) n.y += Math.max(0, h - was.h);
      else continue;
      moved.add(n.id);
    }
  };

  // ── Tidy up: what this edit changed, or the whole board if that's all it asks for ──
  if (edit.tidy) {
    if (!diff.length && !edit.title) for (const n of nodes.values()) if (n.kind !== "frame") touched.add(n.parent ?? "");
    for (const e of edges) if (newEdges.has(e.id)) touched.add(nodes.get(e.from)!.parent ?? "");
    for (const id of touched) {
      const kids = group(id);
      if (kids.length < 2) continue;
      const r = rects();
      const b = boundsOf(kids.map((k) => r.get(k.id)!));
      const f = id ? nodes.get(id) : undefined;
      const laid = layBlock(kids.map((k) => k.id), f ? { x: f.x + PAD, y: f.y + PAD } : b, id || undefined);
      const block = { x: b.x, y: b.y, w: laid.width, h: laid.height };
      const frames = [...nodes.values()].filter((n) => n.kind === "frame").map((n) => r.get(n.id)!);
      if (!f && frames.some((fr) => overlap(block, fr, GAP - 1))) {
        // It no longer fits between the frames: move the block beside them.
        const right = boundsOf(frames);
        layBlock(kids.map((k) => k.id), { x: snap(right.x + right.w + 96), y: snap(right.y) }, undefined);
      }
      diff.push({ type: "add", text: f ? `${quote(f)}: tidied up` : frames.length ? "Items outside frames: tidied up" : "Tidied up" });
    }
  }
  for (const id of touched) if (id) fitFrame(id, !!edit.tidy || added.has(id));

  // ── Arrows leave and enter on the sides that face each other now ──
  const r = rects();
  for (const n of nodes.values()) if (n.parent && moved.has(n.parent)) moved.add(n.id);
  edges = edges.map((e) => {
    if (!newEdges.has(e.id) && !moved.has(e.from) && !moved.has(e.to)) return e;
    const dir = flow.get(e.from) === flow.get(e.to) ? flow.get(e.from) : undefined;
    const others = [...nodes.values()].filter((n) => n.kind !== "frame" && n.id !== e.from && n.id !== e.to).map((n) => r.get(n.id)!);
    return { ...e, ...sidesFor(r.get(e.from)!, r.get(e.to)!, dir, others) };
  });

  const after = sanitize([...nodes.values()], edges);
  // Undefined fields can't be stored, and would look like a change later.
  return { ...(JSON.parse(JSON.stringify(after)) as Items), diff, keys };
}

// ── Undo ─────────────────────────────────────────

/** What an edit did, item by item, so undoing it leaves alone whatever was changed afterwards. */
export type EditRecord = {
  added: Items;
  removed: Items;
  nodes: { before: StoredNode; after: StoredNode }[];
  edges: { before: StoredEdge; after: StoredEdge }[];
};

const same = (a: unknown, b: unknown) => (a || undefined) === (b || undefined);
const differs = (a: object, b: object) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].some((k) => !same(a[k as never], b[k as never]));

export function recordEdit(before: Items, after: Items): EditRecord {
  function compare<T extends { id: string }>(a: T[], b: T[]) {
    const was = new Map(a.map((x) => [x.id, x]));
    const now = new Map(b.map((x) => [x.id, x]));
    return {
      added: b.filter((x) => !was.has(x.id)),
      removed: a.filter((x) => !now.has(x.id)),
      changed: a.flatMap((x) => (now.has(x.id) && differs(x, now.get(x.id)!) ? [{ before: x, after: now.get(x.id)! }] : [])),
    };
  }
  const n = compare(before.nodes, after.nodes);
  const e = compare(before.edges, after.edges);
  return {
    added: { nodes: n.added, edges: e.added },
    removed: { nodes: n.removed, edges: e.removed },
    nodes: n.changed,
    edges: e.changed,
  };
}

/** Puts back each field the edit changed, unless it has been changed again since. */
function restore<T extends { id: string }>(now: T, change: { before: T; after: T } | undefined, together: string[]): T {
  if (!change) return now;
  const { before, after } = change as { before: Record<string, unknown>; after: Record<string, unknown> };
  const cur = now as Record<string, unknown>;
  const out = { ...cur };
  const alone = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !together.includes(k)).map((k) => [k]);
  for (const fields of [together, ...alone]) {
    if (fields.every((k) => same(before[k], after[k])) || !fields.every((k) => same(cur[k], after[k]))) continue;
    for (const k of fields) {
      if (before[k] === undefined) delete out[k];
      else out[k] = before[k];
    }
  }
  return out as T;
}

export function undoEdit(now: Items, rec: EditRecord): Items {
  // Something added and then rewritten by hand stays.
  const drop = new Set(rec.added.nodes.filter((a) => same(now.nodes.find((n) => n.id === a.id)?.text, a.text)).map((n) => n.id));
  const dropEdges = new Set(rec.added.edges.map((e) => e.id));
  const back = <T extends { id: string }>(list: T[], removed: T[]) => [...list, ...removed.filter((r) => !list.some((x) => x.id === r.id))];
  return sanitize(
    back(
      now.nodes.filter((n) => !drop.has(n.id)).map((n) => restore(n, rec.nodes.find((c) => c.after.id === n.id), ["x", "y", "parent"])),
      rec.removed.nodes,
    ),
    back(
      now.edges.filter((e) => !dropEdges.has(e.id)).map((e) => restore(e, rec.edges.find((c) => c.after.id === e.id), ["fromSide", "toSide"])),
      rec.removed.edges,
    ),
  );
}
