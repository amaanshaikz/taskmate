import { createClient } from "@/lib/supabase/server";
import { toUIMessage } from "@/lib/ai/agent";
import type { ChatEntry } from "@/lib/ai/types";
import type { SavedChat, UIMessage } from "@/lib/chat-types";
import type { ActionRow } from "@/lib/types";
import { ATTACHMENT_BUCKET, kindOf } from "@/lib/attachments";

/** A saved chat, for the assistant to show. Row-level security keeps this to the user's own chats. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Chat not found" }, { status: 404 });
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const [conversation, rows, actions] = await Promise.all([
    sb.from("conversations").select("id,model").eq("id", id).maybeSingle(),
    sb.from("messages").select("id,content").eq("conversation_id", id).order("seq"),
    sb.from("actions").select("*").eq("conversation_id", id).order("seq"),
  ]);
  const error = conversation.error ?? rows.error ?? actions.error;
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!conversation.data) return Response.json({ error: "Chat not found" }, { status: 404 });

  const messages = (rows.data ?? [])
    .map((r) => toUIMessage(r.id, r.content as ChatEntry))
    .filter((m): m is UIMessage => m !== null);

  // Short-lived links so attached images can be shown in the chat.
  const imagePaths = messages.flatMap((m) =>
    (m.attachments ?? []).filter((a) => kindOf(a.type) === "image").map((a) => a.path),
  );
  if (imagePaths.length) {
    const { data: signed } = await sb.storage.from(ATTACHMENT_BUCKET).createSignedUrls(imagePaths, 60 * 60);
    const urls = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    for (const m of messages) {
      m.attachments = m.attachments?.map((a) => ({ ...a, url: urls.get(a.path) ?? undefined }));
    }
  }

  const chat: SavedChat = { messages, actions: (actions.data ?? []) as ActionRow[], model: conversation.data.model };
  return Response.json(chat);
}
