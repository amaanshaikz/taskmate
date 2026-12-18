import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { parseStored } from "@/lib/board";
import type { Task } from "@/lib/types";
import { BoardEditor } from "@/components/board/board-editor";

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/plan/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("boards").select("title").eq("id", id).maybeSingle();
  return { title: data?.title ?? "Plan" };
}

export default async function BoardPage({ params }: PageProps<"/plan/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await requireUser();

  const [{ data: board }, categories, { data: open }] = await Promise.all([
    supabase.from("boards").select("id,title,nodes,edges,version").eq("id", id).maybeSingle(),
    getCategories(supabase),
    // Open tasks, for the "add a task card" picker.
    supabase
      .from("tasks")
      .select("*")
      .neq("status", "done")
      .is("parent_id", null)
      .order("due_at", { ascending: true, nullsFirst: false })
      .limit(500),
  ]);
  if (!board) notFound();

  const content = parseStored(board.nodes, board.edges);

  // Task cards always show the task as it is now, so fetch the ones on the board.
  const tasks = (open ?? []) as Task[];
  const have = new Set(tasks.map((t) => t.id));
  const missing = [...new Set(content.nodes.flatMap((n) => (n.taskId && !have.has(n.taskId) ? [n.taskId] : [])))];
  if (missing.length) {
    const { data } = await supabase.from("tasks").select("*").in("id", missing);
    tasks.push(...((data ?? []) as Task[]));
  }

  return (
    <BoardEditor
      key={board.id}
      boardId={board.id}
      title={board.title}
      version={board.version}
      initial={content}
      tasks={tasks}
      categories={categories}
    />
  );
}
