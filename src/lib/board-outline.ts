// Turns a board into a short text outline for the AI: frames, items in reading order,
// and arrows by name. Each item starts with its #id, which is how the AI says what to change.
// It never sees coordinates, which keeps it cheap and reliable.

import type { StoredEdge, StoredNode } from "@/lib/board";

export type OutlineTask = { title: string; due: string | null; status: string; category: string | null };

const MAX_CHARS = 15_000;
const MAX_TEXT = 300;

function kindLabel(n: StoredNode) {
  if (n.kind === "shape") {
    return { box: "box", rounded: "rounded box", diamond: "decision", circle: "circle" }[n.shape ?? "box"];
  }
  return { sticky: "note", text: "text", frame: "frame", task: "task card" }[n.kind] ?? n.kind;
}

function clip(text: string) {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > MAX_TEXT ? one.slice(0, MAX_TEXT - 1) + "…" : one;
}

/** Reading order: top to bottom in rough rows, then left to right. */
function readingOrder(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.round(a.y / 48) - Math.round(b.y / 48) || a.x - b.x;
}

/**
 * @param only  ids of the items to include (a frame brings everything inside it).
 *              Leave out for the whole board.
 */
export function outlineBoard({
  title,
  nodes,
  edges,
  tasks,
  only,
}: {
  title: string;
  nodes: StoredNode[];
  edges: StoredEdge[];
  tasks: Map<string, OutlineTask>;
  only?: string[];
}): { text: string; count: number } {
  let picked = nodes;
  if (only?.length) {
    const ids = new Set(only);
    for (const n of nodes) if (n.parent && ids.has(n.parent)) ids.add(n.id);
    picked = nodes.filter((n) => ids.has(n.id));
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const abs = (n: StoredNode) => {
    const p = n.parent ? byId.get(n.parent) : undefined;
    return { x: n.x + (p?.x ?? 0), y: n.y + (p?.y ?? 0) };
  };

  const describe = (n: StoredNode): string => {
    if (n.kind === "task") {
      const t = n.taskId ? tasks.get(n.taskId) : undefined;
      if (!t) return `[task card] (a task that was deleted)`;
      const bits = [t.status === "done" ? "done" : "open", t.due ? `due ${t.due}` : "no due date", t.category].filter(Boolean);
      return `[task card] ${clip(t.title)} (existing task: ${bits.join(", ")})`;
    }
    const text = n.text?.trim() ? clip(n.text) : "(empty)";
    const color = n.color && n.color !== "neutral" && !(n.kind === "sticky" && n.color === "yellow") ? `, ${n.color}` : "";
    return `[${kindLabel(n)}${color}] ${text}`;
  };

  const lines: string[] = [];
  const frames = picked.filter((n) => n.kind === "frame").sort((a, b) => readingOrder(abs(a), abs(b)));
  // Empty text items say nothing; leave them out.
  const items = picked.filter((n) => n.kind !== "frame" && !(n.kind === "text" && !n.text?.trim()));
  const inFrame = (frameId: string | undefined) =>
    items.filter((n) => (n.parent ?? undefined) === frameId).sort((a, b) => readingOrder(abs(a), abs(b)));

  for (const f of frames) {
    lines.push(`#${f.id} Frame "${clip(f.text || "Frame")}":`);
    const inside = inFrame(f.id);
    if (!inside.length) lines.push("  (empty)");
    for (const n of inside) lines.push(`  - #${n.id} ${describe(n)}`);
  }
  // Items whose frame isn't part of the selection, or that aren't in a frame.
  const frameIds = new Set(frames.map((f) => f.id));
  const loose = items
    .filter((n) => !n.parent || !frameIds.has(n.parent))
    .sort((a, b) => readingOrder(abs(a), abs(b)));
  if (loose.length) {
    if (frames.length) lines.push("Not in a frame:");
    for (const n of loose) lines.push(`${frames.length ? "  " : ""}- #${n.id} ${describe(n)}`);
  }

  const pickedIds = new Set(picked.map((n) => n.id));
  const textOf = (n: StoredNode) =>
    clip(n.kind === "task" ? ((n.taskId && tasks.get(n.taskId)?.title) || "deleted task") : n.text?.trim() || `(empty ${kindLabel(n)})`);
  const uses = new Map<string, number>();
  for (const n of nodes) uses.set(textOf(n), (uses.get(textOf(n)) ?? 0) + 1);
  const name = (id: string) => {
    const n = byId.get(id);
    if (!n) return "?";
    const text = textOf(n);
    return `"${text}"${uses.get(text)! > 1 ? ` #${id}` : ""}`; // two items can say the same
  };
  const arrows = edges.filter((e) => pickedIds.has(e.from) && pickedIds.has(e.to));
  if (arrows.length) {
    lines.push("Arrows (A → B: B comes after A, or A leads to B):");
    for (const e of arrows) {
      lines.push(`  - ${name(e.from)} → ${name(e.to)}${e.label ? ` (label: "${clip(e.label)}")` : ""}${e.dashed ? " (dashed)" : ""}`);
    }
  }

  const scope = only?.length ? `${items.length} selected item${items.length === 1 ? "" : "s"}` : `${items.length} items`;
  let text = `Board "${clip(title)}" (${scope}, ${arrows.length} arrow${arrows.length === 1 ? "" : "s"})\n${lines.join("\n") || "(the board is empty)"}`;
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + "\n… (the rest of the board is cut off)";
  return { text, count: items.length };
}
