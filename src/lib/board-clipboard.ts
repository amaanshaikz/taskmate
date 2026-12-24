// What was last copied on a Plan board, so a note can paste it as a diagram.
// Kept in localStorage so it also works between tabs. The system clipboard holds
// the items' text; when a paste carries that same text, it's this copy.

import { makeDiagram, parseDiagram, type Diagram } from "@/lib/note";
import type { StoredEdge, StoredNode } from "@/lib/board";
import { newId } from "@/lib/board";

const KEY = "taskmate:board-copy";
const clean = (s: string) => s.replace(/\r\n/g, "\n").trim();

type Copied = { text: string; title: string; board: string; nodes: StoredNode[]; edges: StoredEdge[] };

export function rememberCopied({ text, ...source }: Copied, taskTitles: Map<string, string>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ text: clean(text), diagram: makeDiagram({ ...source, partial: true }, taskTitles) }));
  } catch {
    // storage full or blocked: pasting then gives plain text
  }
}

/** The copied items as a diagram, if `text` (from the clipboard) is that copy. A single item pastes as text. */
export function copiedDiagram(text: string): Diagram | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { text: string; diagram: unknown } | null;
    if (!saved || saved.text !== clean(text)) return null;
    const d = parseDiagram(JSON.stringify(saved.diagram));
    if (!d || (d.nodes.length < 2 && d.nodes[0]?.kind !== "task")) return null;
    return { ...d, id: newId() };
  } catch {
    return null;
  }
}
