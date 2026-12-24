// Automatic layout for boards: flows (anything with arrows) go through dagre, loose
// notes become a neat grid. Used on the server for AI drawings and in the editor
// for "Tidy up". Positions are top-left corners, starting at (0, 0).

import { Graph, layout as dagreLayout } from "@dagrejs/dagre";
import type { Side } from "@/lib/board";

export type LayoutItem = { id: string; w: number; h: number };
export type LayoutLink = { from: string; to: string; label?: string };
export type LayoutDirection = "right" | "down";

export type LayoutResult = {
  pos: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
};

const GAP = 32;

/** Lays items out; with no arrows between them they form a grid. */
export function layoutItems(items: LayoutItem[], links: LayoutLink[], dir: LayoutDirection = "right"): LayoutResult {
  const ids = new Set(items.map((i) => i.id));
  const inner = links.filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to);
  if (!inner.length) return grid(items);

  const g = new Graph({ multigraph: true });
  g.setGraph({
    rankdir: dir === "down" ? "TB" : "LR",
    nodesep: dir === "down" ? 56 : 40,
    ranksep: 88,
    marginx: 0,
    marginy: 0,
  });
  g.setDefaultEdgeLabel(() => ({}));
  for (const it of items) g.setNode(it.id, { width: it.w, height: it.h });
  inner.forEach((l, i) => {
    // Room for the label pill so it doesn't sit on top of a box.
    const label = l.label ? { width: Math.min(160, 16 + l.label.length * 7), height: 26, labelpos: "c" } : {};
    g.setEdge(l.from, l.to, label, `e${i}`);
  });
  dagreLayout(g);

  // Items without arrows end up wherever dagre puts them; that's fine for a flow.
  const pos = new Map<string, { x: number; y: number }>();
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const it of items) {
    const n = g.node(it.id);
    const x = n.x - it.w / 2;
    const y = n.y - it.h / 2;
    pos.set(it.id, { x, y });
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + it.w);
    maxY = Math.max(maxY, y + it.h);
  }
  // Snap to the board's 16px grid and start at (0, 0).
  for (const [id, p] of pos) pos.set(id, { x: snap(p.x - minX), y: snap(p.y - minY) });
  return { pos, width: snap(maxX - minX), height: snap(maxY - minY) };
}

/** Rows of up to `cols` items, each row as tall as its tallest item. */
function grid(items: LayoutItem[]): LayoutResult {
  const cols = items.length <= 4 ? items.length : items.length <= 9 ? 3 : 4;
  const colW = Math.max(0, ...items.map((i) => i.w));
  const pos = new Map<string, { x: number; y: number }>();
  let y = 0;
  for (let r = 0; r * cols < items.length; r++) {
    const row = items.slice(r * cols, r * cols + cols);
    row.forEach((it, c) => pos.set(it.id, { x: c * (colW + GAP), y }));
    y += Math.max(...row.map((i) => i.h)) + GAP;
  }
  const width = Math.min(items.length, cols) * (colW + GAP) - GAP;
  return { pos, width: Math.max(0, width), height: Math.max(0, y - GAP) };
}

function snap(v: number) {
  return Math.round(v / 16) * 16;
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Which sides an arrow should leave and enter by, from where the two items sit.
 * In a laid-out flow, an arrow that points back against the flow (a "retry" loop)
 * goes around the top (or the left, in a downward flow) instead of through the boxes.
 * An arrow that would run through one of `others` goes around it, if it can.
 */
export function sidesFor(a: Rect, b: Rect, dir?: LayoutDirection, others: Rect[] = []): { fromSide: Side; toSide: Side } {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (dir === "right" && b.x + b.w <= a.x) return { fromSide: "t", toSide: "t" };
  if (dir === "down" && b.y + b.h <= a.y) return { fromSide: "l", toSide: "l" };
  const across = Math.abs(dx) >= Math.abs(dy);
  const direct: [Side, Side] = across ? (dx >= 0 ? ["r", "l"] : ["l", "r"]) : dy >= 0 ? ["b", "t"] : ["t", "b"];
  const around: [Side, Side][] = across ? [["b", "b"], ["t", "t"]] : [["r", "r"], ["l", "l"]];
  const clear = ([from, to]: [Side, Side]) => !others.some((o) => crosses(a, from, b, to, o));
  const [fromSide, toSide] = [direct, ...around].find(clear) ?? direct;
  return { fromSide, toSide };
}

/** Whether an arrow drawn between these sides (straight lines, square corners) runs through `o`. */
function crosses(a: Rect, from: Side, b: Rect, to: Side, o: Rect) {
  const at = (r: Rect, s: Side) => ({
    x: s === "l" ? r.x : s === "r" ? r.x + r.w : r.x + r.w / 2,
    y: s === "t" ? r.y : s === "b" ? r.y + r.h : r.y + r.h / 2,
  });
  const [p, q] = [at(a, from), at(b, to)];
  const upright = from === "t" || from === "b"; // leaves up or down, so the middle part runs across
  const key = upright ? "y" : "x";
  const mid = from !== to ? (p[key] + q[key]) / 2 : from === "b" || from === "r" ? Math.max(p[key], q[key]) + 24 : Math.min(p[key], q[key]) - 24;
  const [m, n] = upright ? [{ x: p.x, y: mid }, { x: q.x, y: mid }] : [{ x: mid, y: p.y }, { x: mid, y: q.y }];
  return [[p, m], [m, n], [n, q]].some(
    ([s, e]) => Math.min(s.x, e.x) < o.x + o.w && Math.max(s.x, e.x) > o.x && Math.min(s.y, e.y) < o.y + o.h && Math.max(s.y, e.y) > o.y,
  );
}
