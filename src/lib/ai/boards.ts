import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { formatDue } from "@/lib/format";
import { parseStored } from "@/lib/board";
import { outlineBoard, type OutlineTask } from "@/lib/board-outline";
import type { Task } from "@/lib/types";

// Reading the user's Plan boards for the AI. Row-level security keeps this to their own boards.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listBoards(sb: Supabase) {
  const { data, error } = await sb
    .from("boards")
    .select("id,title,updated_at,nodes")
    .order("updated_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []).map((b) => ({
    id: b.id as string,
    title: b.title as string,
    items: Array.isArray(b.nodes) ? b.nodes.filter((n: { kind?: string }) => n?.kind !== "frame").length : 0,
    updated_at: b.updated_at as string,
  }));
}

/** A board's id from its id or title (exact match first, then partial, newest first). */
export async function findBoardId(sb: Supabase, ref: string): Promise<{ id: string; title: string } | null> {
  const key = ref.trim();
  if (!key) return null;
  if (UUID.test(key)) {
    const { data } = await sb.from("boards").select("id,title").eq("id", key).maybeSingle();
    if (data) return data;
  }
  const { data } = await sb
    .from("boards")
    .select("id,title")
    .ilike("title", `%${key.replace(/[%_]/g, " ")}%`)
    .order("updated_at", { ascending: false })
    .limit(10);
  const list = data ?? [];
  return list.find((b) => b.title.toLowerCase() === key.toLowerCase()) ?? list[0] ?? null;
}

/** Finds a board by id or title and outlines it. */
export async function loadBoardOutline(
  sb: Supabase,
  ref: string,
  tz: string,
  only?: string[],
): Promise<{ id: string; title: string; text: string; count: number } | null> {
  const found = await findBoardId(sb, ref);
  if (!found) return null;
  const { data: board } = await sb.from("boards").select("id,title,nodes,edges").eq("id", found.id).maybeSingle();
  if (!board) return null;

  const { nodes, edges } = parseStored(board.nodes, board.edges);

  // Task cards show the task as it is now.
  const taskIds = [...new Set(nodes.flatMap((n) => (n.taskId ? [n.taskId] : [])))];
  const tasks = new Map<string, OutlineTask>();
  if (taskIds.length) {
    const [{ data }, categories] = await Promise.all([
      sb.from("tasks").select("*").in("id", taskIds),
      getCategories(sb),
    ]);
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    for (const t of (data ?? []) as Task[]) {
      tasks.set(t.id, {
        title: t.title,
        due: t.due_at ? formatDue(t.due_at, tz, t.all_day) : null,
        status: t.status,
        category: t.category_id ? (catName.get(t.category_id) ?? null) : null,
      });
    }
  }

  const { text, count } = outlineBoard({ title: board.title, nodes, edges, tasks, only });
  return { id: board.id, title: board.title, text, count };
}
