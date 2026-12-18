import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { availableModelKeys } from "@/lib/ai/registry";
import { DEFAULT_MODEL, findModel } from "@/lib/ai/models";
import { ChatView, type ChatViewProps } from "@/components/chat/chat-view";

export const metadata: Metadata = { title: "Assistant" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function NewChatPage({ searchParams }: PageProps<"/chat">) {
  const { supabase, user } = await requireUser();
  const { q, board: boardId, items, n, send } = await searchParams;
  const { data: profile } = await supabase.from("profiles").select("default_model").eq("id", user.id).maybeSingle();
  const available = availableModelKeys();
  const preferred = findModel(profile?.default_model ?? DEFAULT_MODEL).key;
  const modelKey = available.includes(preferred) ? preferred : (available[0] ?? preferred);

  // Opened from a Plan board ("Ask AI" or "Turn into tasks"): attach that board.
  let board: ChatViewProps["initialBoard"];
  if (typeof boardId === "string" && /^[0-9a-f-]{36}$/i.test(boardId)) {
    const { data } = await supabase.from("boards").select("id,title").eq("id", boardId).maybeSingle();
    if (data) {
      const picked = typeof items === "string" ? items.split(",").filter(Boolean).slice(0, 500) : [];
      const count = typeof n === "string" && /^\d+$/.test(n) ? Number(n) : undefined;
      board = { id: data.id, title: data.title, items: picked.length ? picked : undefined, count };
    }
  }

  return (
    <ChatView
      key="new"
      conversationId={null}
      initialMessages={[]}
      initialActions={[]}
      modelKey={modelKey}
      available={available}
      initialPrompt={typeof q === "string" ? q : undefined}
      initialBoard={board}
      autoSend={send === "1" && typeof q === "string" && !!q.trim()}
    />
  );
}
