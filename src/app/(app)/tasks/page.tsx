import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import type { Task } from "@/lib/types";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: "Tasks" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function TasksPage({ searchParams }: PageProps<"/tasks">) {
  const params = await searchParams;
  const categoryId = typeof params.category === "string" ? params.category : null;
  const showDone = params.done === "1";

  const { supabase } = await requireUser();
  let query = supabase.from("tasks").select("*");
  if (!showDone) query = query.or("status.neq.done,parent_id.not.is.null");
  if (categoryId) query = query.eq("category_id", categoryId);

  const [categories, { data }] = await Promise.all([
    getCategories(supabase),
    query.order("due_at", { ascending: true, nullsFirst: false }).limit(1000),
  ]);

  return (
    <TasksView
      tasks={(data ?? []) as Task[]}
      categories={categories}
      categoryId={categoryId}
      showDone={showDone}
    />
  );
}
