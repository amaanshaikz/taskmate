import type { Metadata } from "next";

export const metadata: Metadata = { title: "Assistant" };

/** The chat itself is in the app frame (components/chat/assistant.tsx), so it carries on between pages. */
export default function ChatPage() {
  return null;
}
