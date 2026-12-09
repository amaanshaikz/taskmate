import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import type { Task } from "@/lib/types";
import { CalendarView } from "./calendar-view";

export const metadata: Metadata = { title: "Calendar" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function CalendarPage() {
  const { supabase } = await requireUser();
  const [categories, { data }] = await Promise.all([
    getCategories(supabase),
    supabase
      .from("tasks")
      .select("*")
      .not("due_at", "is", null)
      .is("parent_id", null)
      .order("due_at")
      .limit(3000),
  ]);
  return <CalendarView tasks={(data ?? []) as Task[]} categories={categories} />;
}
