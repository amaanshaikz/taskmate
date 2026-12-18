// Plan boards: the saved format, shared by the canvas (client) and the server actions.
//
// Boards are stored in Taskmate's own small format rather than React Flow's, so the
// database stays readable (and, later, easy for the AI to read and write):
//   item: { id, kind, x, y, w?, h?, parent?, text?, color?, shape?, size?, taskId? }
//   link: { id, from, to, fromSide?, toSide?, label?, dashed? }

import { z } from "zod";
import type { Edge, Node } from "@xyflow/react";

export const NODE_KINDS = ["sticky", "shape", "text", "frame", "task"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const SHAPES = ["box", "rounded", "diamond", "circle"] as const;
export type ShapeKind = (typeof SHAPES)[number];

export const TEXT_SIZES = ["sm", "md", "lg"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const SIDES = ["t", "r", "b", "l"] as const;
export type Side = (typeof SIDES)[number];

export const BOARD_COLOR_KEYS = [
  "neutral",
  "yellow",
  "orange",
  "red",
  "pink",
  "violet",
  "blue",
  "teal",
  "green",
] as const;
export type BoardColor = (typeof BOARD_COLOR_KEYS)[number];

/** Base hue of each color; "neutral" uses the theme's own greys. */
export const BOARD_COLORS: Record<BoardColor, { label: string; hex: string | null }> = {
  neutral: { label: "Grey", hex: null },
  yellow: { label: "Yellow", hex: "#eab308" },
  orange: { label: "Orange", hex: "#f97316" },
  red: { label: "Red", hex: "#ef4444" },
  pink: { label: "Pink", hex: "#ec4899" },
  violet: { label: "Violet", hex: "#8b5cf6" },
  blue: { label: "Blue", hex: "#3b82f6" },
  teal: { label: "Teal", hex: "#14b8a6" },
  green: { label: "Green", hex: "#22c55e" },
};

/** Fill and border for an item, mixed with the theme so it works in light and dark. */
export function colorStyle(color: BoardColor | undefined, kind: NodeKind) {
  const hex = BOARD_COLORS[color ?? "neutral"]?.hex;
  if (!hex) {
    return kind === "sticky"
      ? { background: "var(--muted)", borderColor: "var(--border-strong)" }
      : { background: "var(--card)", borderColor: "var(--border-strong)" };
  }
  const fill = kind === "sticky" ? 24 : kind === "frame" ? 6 : 14;
  return {
    background: `color-mix(in srgb, ${hex} ${fill}%, var(--card))`,
    borderColor: `color-mix(in srgb, ${hex} ${kind === "sticky" ? 40 : 60}%, var(--card))`,
  };
}

/** Size of a newly added item (multiples of the 16px grid). */
export const DEFAULT_SIZE: Record<NodeKind | ShapeKind, { w: number; h?: number }> = {
  sticky: { w: 192, h: 192 },
  shape: { w: 192, h: 96 },
  box: { w: 192, h: 96 },
  rounded: { w: 192, h: 96 },
  diamond: { w: 160, h: 160 },
  circle: { w: 144, h: 144 },
  text: { w: 240 },
  frame: { w: 640, h: 400 },
  task: { w: 272 },
};

/** Kinds whose height follows their content instead of being stored. */
export const AUTO_HEIGHT = new Set<NodeKind>(["text", "task"]);

export const MAX_NODES = 2000;
export const MAX_EDGES = 4000;

// ── Saved format ─────────────────────────────────

const id = z.string().min(1).max(64);
const coord = z.number().finite().min(-1_000_000).max(1_000_000);
const size = z.number().finite().min(8).max(20_000);

export const StoredNodeSchema = z.object({
  id,
  kind: z.enum(NODE_KINDS),
  x: coord,
  y: coord,
  w: size.optional(),
  h: size.optional(),
  parent: id.optional(),
  text: z.string().max(5000).optional(),
  color: z.enum(BOARD_COLOR_KEYS).optional(),
  shape: z.enum(SHAPES).optional(),
  size: z.enum(TEXT_SIZES).optional(),
  taskId: z.uuid().optional(),
});
export type StoredNode = z.infer<typeof StoredNodeSchema>;

export const StoredEdgeSchema = z.object({
  id,
  from: id,
  to: id,
  fromSide: z.enum(SIDES).optional(),
  toSide: z.enum(SIDES).optional(),
  label: z.string().max(200).optional(),
  dashed: z.boolean().optional(),
});
export type StoredEdge = z.infer<typeof StoredEdgeSchema>;

export const BoardContentSchema = z.object({
  nodes: z.array(StoredNodeSchema).max(MAX_NODES),
  edges: z.array(StoredEdgeSchema).max(MAX_EDGES),
});

/** Drops links to missing items and frames that no longer exist. */
export function sanitize(nodes: StoredNode[], edges: StoredEdge[]) {
  const frames = new Set(nodes.filter((n) => n.kind === "frame").map((n) => n.id));
  const ids = new Set(nodes.map((n) => n.id));
  const cleanNodes = nodes.map((n) =>
    n.parent && (!frames.has(n.parent) || n.kind === "frame") ? { ...n, parent: undefined } : n,
  );
  const cleanEdges = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  return { nodes: cleanNodes, edges: cleanEdges };
}

/** Reads whatever is in the database, skipping anything malformed. */
export function parseStored(nodesJson: unknown, edgesJson: unknown) {
  const nodes = (Array.isArray(nodesJson) ? nodesJson : [])
    .map((n) => StoredNodeSchema.safeParse(n))
    .flatMap((r) => (r.success ? [r.data] : []));
  const edges = (Array.isArray(edgesJson) ? edgesJson : [])
    .map((e) => StoredEdgeSchema.safeParse(e))
    .flatMap((r) => (r.success ? [r.data] : []));
  return sanitize(nodes, edges);
}

// ── React Flow conversion ────────────────────────

export type BoardNodeData = {
  text?: string;
  color?: BoardColor;
  shape?: ShapeKind;
  size?: TextSize;
  taskId?: string;
};
export type BoardNode = Node<BoardNodeData, NodeKind>;
export type BoardEdgeData = { label?: string; dashed?: boolean };
export type BoardEdge = Edge<BoardEdgeData, "flow">;

/** Frames sit behind everything (and before their children, as React Flow needs). */
export function frameFirst(nodes: BoardNode[]): BoardNode[] {
  return [...nodes.filter((n) => n.type === "frame"), ...nodes.filter((n) => n.type !== "frame")];
}

export function toFlowNode(n: StoredNode): BoardNode {
  const data: BoardNodeData = {};
  if (n.text !== undefined) data.text = n.text;
  if (n.color) data.color = n.color;
  if (n.shape) data.shape = n.shape;
  if (n.size) data.size = n.size;
  if (n.taskId) data.taskId = n.taskId;
  return {
    id: n.id,
    type: n.kind,
    position: { x: n.x, y: n.y },
    ...(n.w ? { width: n.w } : {}),
    ...(n.h && !AUTO_HEIGHT.has(n.kind) ? { height: n.h } : {}),
    ...(n.parent ? { parentId: n.parent } : {}),
    ...(n.kind === "frame" ? { zIndex: -1 } : {}),
    data,
  };
}

export function toFlowEdge(e: StoredEdge): BoardEdge {
  return {
    id: e.id,
    type: "flow",
    source: e.from,
    target: e.to,
    sourceHandle: e.fromSide ?? null,
    targetHandle: e.toSide ?? null,
    data: { label: e.label, dashed: e.dashed },
  };
}

const round = (v: number) => Math.round(v * 10) / 10;

export function fromFlowNode(n: BoardNode): StoredNode {
  const kind = n.type;
  const out: StoredNode = { id: n.id, kind, x: round(n.position.x), y: round(n.position.y) };
  if (n.width) out.w = Math.round(n.width);
  if (n.height && !AUTO_HEIGHT.has(kind)) out.h = Math.round(n.height);
  if (n.parentId) out.parent = n.parentId;
  const d = n.data ?? {};
  if (d.text) out.text = d.text;
  if (d.color) out.color = d.color;
  if (d.shape) out.shape = d.shape;
  if (d.size) out.size = d.size;
  if (d.taskId) out.taskId = d.taskId;
  return out;
}

export function fromFlowEdge(e: BoardEdge): StoredEdge {
  const out: StoredEdge = { id: e.id, from: e.source, to: e.target };
  if (e.sourceHandle && (SIDES as readonly string[]).includes(e.sourceHandle)) out.fromSide = e.sourceHandle as Side;
  if (e.targetHandle && (SIDES as readonly string[]).includes(e.targetHandle)) out.toSide = e.targetHandle as Side;
  if (e.data?.label?.trim()) out.label = e.data.label.trim();
  if (e.data?.dashed) out.dashed = true;
  return out;
}

export function toStored(nodes: BoardNode[], edges: BoardEdge[]) {
  return { nodes: nodes.map(fromFlowNode), edges: edges.map(fromFlowEdge) };
}

export function newId() {
  return crypto.randomUUID().slice(0, 8) + Date.now().toString(36).slice(-4);
}

export type BoardSummary = {
  id: string;
  title: string;
  updated_at: string;
  count: number;
  /** A few rectangles for the list thumbnail: [x, y, w, h, kind, color]. */
  preview: [number, number, number, number, NodeKind, BoardColor | null][];
};

/** Small thumbnail data for the boards list (absolute positions, at most 120 items). */
export function previewOf(nodes: StoredNode[]): BoardSummary["preview"] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.slice(0, 120).map((n) => {
    const p = n.parent ? byId.get(n.parent) : undefined;
    const size = n.kind === "shape" ? DEFAULT_SIZE[n.shape ?? "box"] : DEFAULT_SIZE[n.kind];
    return [
      n.x + (p?.x ?? 0),
      n.y + (p?.y ?? 0),
      n.w ?? size.w,
      n.h ?? size.h ?? 64,
      n.kind,
      n.color ?? null,
    ];
  });
}
