import type { Metadata } from "next";
import { connection } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import type { Task } from "@/lib/types";
import { TodayView } from "./today-view";

export const metadata: Metadata = { title: "Today" };

/** Done tasks from the last 36 hours, so "Completed today" works in any timezone. */
function recentCutoff() {
  return new Date(Date.now() - 36 * 3600 * 1000).toISOString();
}

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function TodayPage() {
  const { supabase } = await requireUser();
  await connection(); // the cutoff below depends on the current time
  const since = recentCutoff();
  const [categories, { data }] = await Promise.all([
    getCategories(supabase),
    supabase
      .from("tasks")
      .select("*")
      .or(`status.neq.done,completed_at.gte.${since},parent_id.not.is.null`)
      .order("due_at", { ascending: true, nullsFirst: false }),
  ]);
  return <TodayView tasks={(data ?? []) as Task[]} categories={categories} />;
}
