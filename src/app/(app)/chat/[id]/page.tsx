import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { availableModelKeys } from "@/lib/ai/registry";
import { toUIMessage } from "@/lib/ai/agent";
import type { ChatEntry } from "@/lib/ai/types";
import type { UIMessage } from "@/lib/chat-types";
import type { ActionRow } from "@/lib/types";
import { ChatView } from "@/components/chat/chat-view";

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/chat/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("conversations").select("title").eq("id", id).maybeSingle();
  return { title: data?.title ?? "Chat" };
}

export default async function ChatPage({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const { supabase } = await requireUser();

  const [{ data: conversation }, { data: rows }, { data: actions }] = await Promise.all([
    supabase.from("conversations").select("id,model").eq("id", id).maybeSingle(),
    supabase.from("messages").select("id,role,content").eq("conversation_id", id).order("seq"),
    supabase.from("actions").select("*").eq("conversation_id", id).order("seq"),
  ]);
  if (!conversation) notFound();

  const messages = (rows ?? [])
    .map((r) => toUIMessage(r.id, r.content as ChatEntry))
    .filter((m): m is UIMessage => m !== null);

  return (
    <ChatView
      key={id}
      conversationId={id}
      initialMessages={messages}
      initialActions={(actions ?? []) as ActionRow[]}
      modelKey={conversation.model}
      available={availableModelKeys()}
    />
  );
}
