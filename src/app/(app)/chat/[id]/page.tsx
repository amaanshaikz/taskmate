import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/chat/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("conversations").select("title").eq("id", id).maybeSingle();
  return { title: data?.title ?? "Chat" };
}

/** The app frame shows the chat named in the address (components/chat/assistant.tsx). */
export default function SavedChatPage() {
  return null;
}
