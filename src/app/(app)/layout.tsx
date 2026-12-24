import { Suspense } from "react";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { defaultModel } from "@/lib/ai/default-model";
import { AppShell } from "@/components/shell/app-shell";
import { ShellSkeleton } from "@/components/shell/skeletons";
import type { Conversation, Task } from "@/lib/types";

// Every page here needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <ShellWithData>{children}</ShellWithData>
    </Suspense>
  );
}

async function ShellWithData({ children }: { children: React.ReactNode }) {
  const { supabase, user } = await requireUser();

  const [categories, { data: conversations }, { data: openTasks }, chat] = await Promise.all([
    getCategories(supabase),
    supabase
      .from("conversations")
      .select("id,title,model,updated_at")
      .order("updated_at", { ascending: false })
      .limit(40),
    supabase
      .from("tasks")
      .select("id,due_at,all_day,category_id,status,parent_id")
      .neq("status", "done")
      .is("parent_id", null),
    defaultModel(supabase, user.id),
  ]);

  return (
    <AppShell
      modelKey={chat.modelKey}
      available={chat.available}
      email={user.email ?? ""}
      categories={categories}
      conversations={(conversations ?? []) as Conversation[]}
      openTasks={(openTasks ?? []) as Pick<Task, "id" | "due_at" | "all_day" | "category_id">[]}
    >
      {children}
    </AppShell>
  );
}
