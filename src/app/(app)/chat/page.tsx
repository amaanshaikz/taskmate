import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { availableModelKeys } from "@/lib/ai/registry";
import { DEFAULT_MODEL, findModel } from "@/lib/ai/models";
import { ChatView } from "@/components/chat/chat-view";

export const metadata: Metadata = { title: "Assistant" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function NewChatPage({ searchParams }: PageProps<"/chat">) {
  const { supabase, user } = await requireUser();
  const { q } = await searchParams;
  const { data: profile } = await supabase.from("profiles").select("default_model").eq("id", user.id).maybeSingle();
  const available = availableModelKeys();
  const preferred = findModel(profile?.default_model ?? DEFAULT_MODEL).key;
  const modelKey = available.includes(preferred) ? preferred : (available[0] ?? preferred);

  return (
    <ChatView
      key="new"
      conversationId={null}
      initialMessages={[]}
      initialActions={[]}
      modelKey={modelKey}
      available={available}
      initialPrompt={typeof q === "string" ? q : undefined}
    />
  );
}
