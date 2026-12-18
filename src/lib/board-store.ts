import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import { MAX_EDGES, MAX_NODES, parseStored, sanitize, type StoredEdge, type StoredNode } from "@/lib/board";

// Server-side reads and writes of whole boards, used by the AI. Every write is
// checked against the version it started from, the same way the editor saves,
// so a change made on another device in the meantime is never overwritten.

export type LoadedBoard = {
  id: string;
  title: string;
  version: number;
  nodes: StoredNode[];
  edges: StoredEdge[];
};

export async function loadBoard(sb: Supabase, id: string): Promise<LoadedBoard | null> {
  const { data, error } = await sb.from("boards").select("id,title,version,nodes,edges").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { nodes, edges } = parseStored(data.nodes, data.edges);
  return { id: data.id, title: data.title, version: data.version, nodes, edges };
}

/**
 * Applies `change` to the latest copy of the board and saves it. If someone saved
 * in between, it reloads and tries again (a few times) rather than overwriting.
 */
export async function changeBoard(
  sb: Supabase,
  id: string,
  change: (board: LoadedBoard) => { nodes: StoredNode[]; edges: StoredEdge[] },
): Promise<LoadedBoard> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const board = await loadBoard(sb, id);
    if (!board) throw new Error("That board no longer exists.");
    const changed = change(board);
    const next = sanitize(changed.nodes, changed.edges);
    if (next.nodes.length > MAX_NODES || next.edges.length > MAX_EDGES) {
      throw new Error("That board is full. Start a new board for this.");
    }
    const { data, error } = await sb
      .from("boards")
      .update({ nodes: next.nodes, edges: next.edges, version: board.version + 1 })
      .eq("id", id)
      .eq("version", board.version)
      .select("version")
      .maybeSingle();
    if (error) {
      if (error.message.includes("boards_size")) throw new Error("That board is too big to add more to.");
      throw new Error(error.message);
    }
    if (data) return { ...board, ...next, version: data.version };
  }
  throw new Error("The board kept changing while saving. Try again in a moment.");
}

export async function createBoard(sb: Supabase, title: string, nodes: StoredNode[], edges: StoredEdge[]) {
  const clean = sanitize(nodes, edges);
  const { data, error } = await sb
    .from("boards")
    .insert({ title: title.slice(0, 80) || "Untitled board", nodes: clean.nodes, edges: clean.edges })
    .select("id,title")
    .single();
  if (error) {
    if (error.message.includes("boards")) throw new Error("Plan boards aren't set up yet. Run supabase/migrations/005_boards.sql.");
    throw new Error(error.message);
  }
  return data as { id: string; title: string };
}

/** What a drawing added, kept in the activity log so it can be undone. */
export type DrawingRecord = {
  board_id: string;
  node_ids: string[];
  edge_ids: string[];
  created_board: boolean;
};

/** Undo for an AI drawing: removes what it added (and the board, if it made one that's otherwise empty). */
export async function undoDrawing(sb: Supabase, rec: DrawingRecord) {
  const remove = new Set(rec.node_ids);
  const removeEdges = new Set(rec.edge_ids);
  const board = await loadBoard(sb, rec.board_id);
  if (!board) return; // already gone
  if (rec.created_board && board.nodes.every((n) => remove.has(n.id))) {
    const { error } = await sb.from("boards").delete().eq("id", rec.board_id);
    if (error) throw new Error(error.message);
    return;
  }
  await changeBoard(sb, rec.board_id, (b) => ({
    nodes: b.nodes.filter((n) => !remove.has(n.id)),
    edges: b.edges.filter((e) => !removeEdges.has(e.id) && !remove.has(e.from) && !remove.has(e.to)),
  }));
}

/**
 * Records a drawing in the activity log so it can be undone. Needs
 * supabase/migrations/006_board_activity.sql; without it the drawing still
 * happens, there's just no Undo button.
 */
export async function logDrawing(sb: Supabase, rec: DrawingRecord): Promise<string | undefined> {
  const { data, error } = await sb
    .from("activity_log")
    .insert({ actor: "ai", action: "draw", entity: "board", entity_id: rec.board_id, before: null, after: rec })
    .select("id")
    .single();
  return error ? undefined : (data.id as string);
}
