import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { rejectPending, runAgent } from "@/lib/ai/agent";
import { findModel } from "@/lib/ai/models";
import { eventStream } from "@/lib/ai/stream";
import { isValidTimeZone, nowLabel } from "@/lib/format";
import type { ChatEntry } from "@/lib/ai/types";

export const maxDuration = 120;

const Body = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  text: z.string().trim().min(1).max(8000),
  model: z.string(),
  timezone: z.string().optional(),
});

export async function POST(req: Request) {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { text, timezone } = parsed.data;
  const modelKey = findModel(parsed.data.model).key;

  const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const tz = isValidTimeZone(timezone) ? timezone : (profile?.timezone ?? "UTC");
  if (profile && profile.timezone !== tz) {
    await sb.from("profiles").update({ timezone: tz }).eq("id", user.id);
  }

  // The model call is not tied to the request, so a reply still gets saved if
  // the page is closed mid-answer.
  return eventStream(async (emit) => {
    let conversationId = parsed.data.conversationId ?? null;

    if (conversationId) {
      await sb.from("conversations").update({ model: modelKey }).eq("id", conversationId);
      // Sending a new message while changes wait = those changes are declined.
      await rejectPending(sb, conversationId, emit);
    } else {
      const title = text.length > 60 ? text.slice(0, 57).trimEnd() + "…" : text;
      const { data, error } = await sb
        .from("conversations")
        .insert({ title, model: modelKey })
        .select("id,title")
        .single();
      if (error) throw new Error(error.message);
      conversationId = data.id as string;
      emit({ type: "conversation", id: data.id, title: data.title });
    }

    const categories = await getCategories(sb);
    const entry: ChatEntry = {
      role: "user",
      text,
      context: `Now: ${nowLabel(tz)}\nCategories: ${categories.map((c) => c.name).join(", ") || "none yet"}`,
    };
    const { data: saved, error } = await sb
      .from("messages")
      .insert({ conversation_id: conversationId, role: "user", content: entry })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    emit({ type: "user_saved", id: saved.id });

    await runAgent({
      sb,
      conversationId,
      modelKey,
      tz,
      autoApprove: profile?.auto_approve ?? false,
      emit,
    });
  });
}
