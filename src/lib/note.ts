// Notes: the saved format, shared by the editor (client) and the server.
//
// A note is Markdown. Two things go beyond plain Markdown:
//   - a diagram copied from a Plan board is a fenced block with its items as one line of JSON:
//       ```taskmate-diagram
//       {"id":"…","title":"…","board":"<board id>","nodes":[…],"edges":[…]}
//       ```
//     It's a snapshot: later changes to the board don't change the note.
//   - a pasted image is ![name](taskmate-file:<path in the attachments bucket>)
//
// The AI never sees the JSON. For it, each diagram is folded into a short token,
// {{diagram:<id>}}, and put back afterwards, so an edit can't damage a diagram.

import { z } from "zod";
import {
  DEFAULT_SIZE,
  MAX_EDGES,
  MAX_NODES,
  StoredEdgeSchema,
  StoredNodeSchema,
  newId,
  sanitize,
  type StoredEdge,
  type StoredNode,
} from "@/lib/board";
import { outlineBoard } from "@/lib/board-outline";

export const MAX_TITLE = 120;
/** A little under the database's limit, which counts bytes. */
export const MAX_CONTENT_BYTES = 990_000;
export const DIAGRAM_LANG = "taskmate-diagram";
export const FILE_SCHEME = "taskmate-file:";

export type NoteSummary = { id: string; title: string; updated_at: string; excerpt: string; diagrams: number };

// ── Diagrams ─────────────────────────────────────

const DiagramSchema = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  title: z.string().max(200),
  board: z.uuid().optional(),
  /** Only some of the board's items, so "Update" refreshes just those. */
  partial: z.boolean().optional(),
  nodes: z.array(StoredNodeSchema).max(MAX_NODES),
  edges: z.array(StoredEdgeSchema).max(MAX_EDGES),
});
export type Diagram = z.infer<typeof DiagramSchema>;

export function parseDiagram(json: string): Diagram | null {
  try {
    const parsed = DiagramSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function diagramBlock(d: Diagram) {
  return `\`\`\`${DIAGRAM_LANG}\n${JSON.stringify(d)}\n\`\`\``;
}

/** Everything `ids` refers to, plus the contents of any frame in it. */
export function pickItems(nodes: StoredNode[], edges: StoredEdge[], only?: string[]) {
  if (!only?.length) return { nodes, edges };
  const ids = new Set(only);
  for (const n of nodes) if (n.parent && ids.has(n.parent)) ids.add(n.id);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const picked = nodes
    .filter((n) => ids.has(n.id))
    .map((n) => {
      const p = n.parent && !ids.has(n.parent) ? byId.get(n.parent) : undefined;
      return p ? { ...n, parent: undefined, x: n.x + p.x, y: n.y + p.y } : n;
    });
  return { nodes: picked, edges: edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
}

/** A snapshot of board items. Task cards keep the task's title as it is now. */
export function makeDiagram(
  source: { title: string; board?: string; partial?: boolean; nodes: StoredNode[]; edges: StoredEdge[] },
  taskTitles: Map<string, string>,
): Diagram {
  const nodes = source.nodes
    .filter((n) => n.kind !== "text" || n.text?.trim())
    .map((n) => (n.kind === "task" ? { ...n, text: (n.taskId && taskTitles.get(n.taskId)) || n.text || "Deleted task" } : n));
  const clean = sanitize(nodes, source.edges);
  return { id: newId(), title: source.title.slice(0, 200), board: source.board, ...(source.partial ? { partial: true } : {}), ...clean };
}

/** Where an item sits, frames taken into account. */
export function diagramRects(nodes: StoredNode[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return new Map(
    nodes.map((n) => {
      const p = n.parent ? byId.get(n.parent) : undefined;
      const d = n.kind === "shape" ? DEFAULT_SIZE[n.shape ?? "box"] : DEFAULT_SIZE[n.kind];
      const w = n.w ?? d.w;
      let h = n.h ?? d.h ?? 72;
      if (n.kind === "text") {
        // Text has no stored height: estimate it from its size and length.
        const [charW, lineH] = { sm: [7, 20], md: [9, 26], lg: [14, 36] }[n.size ?? "md"];
        const perLine = Math.max(1, Math.floor((w - 12) / charW));
        const rows = (n.text ?? "").split("\n").reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / perLine)), 0);
        h = rows * lineH + 8;
      }
      return [n.id, { x: n.x + (p?.x ?? 0), y: n.y + (p?.y ?? 0), w, h }] as const;
    }),
  );
}

/** What the AI reads for a diagram: its items and arrows as text. */
export function diagramOutline(d: Diagram) {
  // Task cards are only a picture here, so describe them as plain boxes.
  const nodes = d.nodes.map((n) => (n.kind === "task" ? { ...n, kind: "shape" as const, shape: "box" as const } : n));
  return outlineBoard({ title: d.title, nodes, edges: d.edges, tasks: new Map() }).text;
}

// ── Folding diagrams away for the AI ─────────────

const FENCE = new RegExp(`^\`\`\`${DIAGRAM_LANG}[ \\t]*\\n([^\\n]*)\\n\`\`\`[ \\t]*$`, "gm");
const TOKEN = /\{\{diagram:([\w-]{1,64})\}\}/g;
/** A board the AI wants put into a note, by id or title. */
export const BOARD_TOKEN = /\{\{board:([^{}\n]{1,200})\}\}/g;

export type Folded = { text: string; diagrams: Map<string, Diagram> };

export function foldDiagrams(content: string): Folded {
  const diagrams = new Map<string, Diagram>();
  const text = content.replace(FENCE, (whole, json: string) => {
    const d = parseDiagram(json);
    if (!d) return whole;
    // The same diagram pasted twice needs two ids, or one edit would hit both.
    let id = d.id;
    for (let n = 2; diagrams.has(id); n++) id = `${d.id.slice(0, 58)}-${n}`;
    diagrams.set(id, { ...d, id });
    return `{{diagram:${id}}}`;
  });
  return { text, diagrams };
}

export const findDiagram = (content: string, id: string) => foldDiagrams(content).diagrams.get(id) ?? null;

/** Swaps one diagram's picture for another, leaving the rest of the note exactly as it is. */
export function replaceDiagram(content: string, id: string, next: Diagram) {
  const order = [...foldDiagrams(content).diagrams.keys()];
  return content.replace(FENCE, (whole, json: string) => (parseDiagram(json) && order.shift() === id ? diagramBlock(next) : whole));
}

/** Puts the diagrams back. Anything else that looks like a token is left as the text it is. */
export function unfoldDiagrams(text: string, diagrams: Map<string, Diagram>) {
  return text
    .replace(TOKEN, (whole, id: string) => {
      const d = diagrams.get(id);
      return d ? `\n\n${diagramBlock(d)}\n\n` : whole;
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Readable text for previews and list excerpts: diagrams by name. */
export function readable(text: string, diagrams: Map<string, Diagram>) {
  return text.replace(TOKEN, (whole, id: string) => {
    const d = diagrams.get(id);
    return d ? `[Diagram: ${d.title}]` : whole;
  });
}

/** The first lines of text, without Markdown marks, for the notes list. */
export function excerptOf(content: string) {
  const { text, diagrams } = foldDiagrams(content);
  return {
    excerpt: text
      .replace(TOKEN, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^\s*(#{1,6}|>|[-*+]( \[[ xX]\])?|\d+\.|```\w*|\|[-| :]+\|)\s*/gm, "")
      .replace(/[*_`~|]+/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ ?\n\s*/g, "\n")
      .trim()
      .slice(0, 320),
    diagrams: diagrams.size,
  };
}

export function byteLength(s: string) {
  return new TextEncoder().encode(s).length;
}

// ── Edits ────────────────────────────────────────

export type NoteEdits = {
  title?: string;
  /** Replaces the whole note. */
  content?: string;
  edits?: { find: string; replace: string }[];
  append?: string;
};

/** Applies the AI's edits to a folded note. Errors are written for the model, so it can fix them. */
export function applyEdits(text: string, change: NoteEdits): string {
  let next = change.content !== undefined ? change.content : text;
  for (const { find, replace } of change.edits ?? []) {
    const first = next.indexOf(find);
    const short = find.length > 80 ? find.slice(0, 79) + "…" : find;
    if (first < 0) throw new Error(`The note doesn't contain "${short}". Read the note again and copy the text exactly.`);
    if (next.indexOf(find, first + 1) >= 0) {
      throw new Error(`"${short}" appears more than once. Include more of the text around it.`);
    }
    next = next.slice(0, first) + replace + next.slice(first + find.length);
  }
  if (change.append?.trim()) next = `${next.trimEnd()}\n\n${change.append.trim()}`;
  return next.trim();
}

// ── Before / after, for the approval card ────────

export type DiffLine = { type: "add" | "del" | "same" | "gap"; text: string };

/** Line-by-line comparison, with two lines of context around each change. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  // Skip what's the same at both ends, so only the changed middle is compared.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const all: DiffLine[] = a.slice(0, start).map((text) => ({ type: "same", text }));

  if (midA.length * midB.length > 1_000_000) {
    // Too much changed to compare line by line: show it as replaced.
    all.push(...midA.map((text): DiffLine => ({ type: "del", text })), ...midB.map((text): DiffLine => ({ type: "add", text })));
  } else {
    const n = midA.length;
    const m = midB.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        all.push({ type: "same", text: midA[i] });
        i++;
        j++;
      } else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) {
        all.push({ type: "del", text: midA[i++] });
      } else {
        all.push({ type: "add", text: midB[j++] });
      }
    }
  }
  all.push(...a.slice(endA).map((text): DiffLine => ({ type: "same", text })));

  if (!all.some((l) => l.type !== "same" && l.text.trim())) return []; // nothing but blank lines changed

  const near = (i: number) => {
    for (let d = -2; d <= 2; d++) if (all[i + d] && all[i + d].type !== "same") return true;
    return false;
  };
  const out: DiffLine[] = [];
  all.forEach((l, i) => {
    if (l.type !== "same" ? l.text.trim() : near(i) && l.text.trim()) out.push(l);
    else if (l.type === "same" && l.text.trim() && out.at(-1)?.type !== "gap") out.push({ type: "gap", text: "" });
  });
  return out;
}
