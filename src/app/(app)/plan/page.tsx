import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { parseStored, previewOf, type BoardSummary } from "@/lib/board";
import { BoardsList } from "./boards-list";

export const metadata: Metadata = { title: "Plan" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function PlanPage() {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from("boards")
    .select("id,title,updated_at,nodes")
    .order("updated_at", { ascending: false })
    .limit(200);

  const boards: BoardSummary[] = (data ?? []).map((b) => {
    const { nodes } = parseStored(b.nodes, []);
    return { id: b.id, title: b.title, updated_at: b.updated_at, count: nodes.filter((n) => n.kind !== "frame").length, preview: previewOf(nodes) };
  });

  // A missing table means migration 005 hasn't been run yet.
  const setupNeeded = !!error && /boards/.test(error.message);
  return <BoardsList boards={boards} setupNeeded={setupNeeded} />;
}
