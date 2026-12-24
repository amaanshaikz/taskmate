import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { finalizeMessage, runAgent } from "@/lib/ai/agent";
import { eventStream } from "@/lib/ai/stream";
import { runWriteTool, validateInput } from "@/lib/ai/tools";
import type { ActionRow } from "@/lib/types";

export const maxDuration = 120;

// Approve or reject one or more pending AI changes. When the last pending
// change of a message is decided, the AI continues with the results.

const Body = z.object({
  decisions: z
    .array(z.object({ id: z.string().uuid(), decision: z.enum(["approve", "reject"]) }))
    .min(1)
    .max(50),
});

export async function POST(req: Request) {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });

  const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const tz = profile?.timezone ?? "UTC";

  return eventStream(async (emit) => {
    const touched = new Map<string, string>(); // message_id → conversation_id

    for (const { id, decision } of parsed.data.decisions) {
      const now = new Date().toISOString();

      if (decision === "reject") {
        const { data } = await sb
          .from("actions")
          .update({
            status: "rejected",
            decided_at: now,
            result: { ok: false, message: "The user declined this change." },
          })
          .eq("id", id)
          .eq("status", "pending")
          .select("*")
          .maybeSingle();
        if (data) {
          emit({ type: "action_update", action: data as ActionRow });
          touched.set(data.message_id, data.conversation_id);
        }
        continue;
      }

      // Claim the action first so a double tap can't run it twice.
      const { data: claimed } = await sb
        .from("actions")
        .update({ status: "approved", decided_at: now })
        .eq("id", id)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();
      if (!claimed) continue;
      touched.set(claimed.message_id, claimed.conversation_id);

      const valid = validateInput(claimed.tool, claimed.input);
      let update: Partial<ActionRow>;
      if (!valid.ok) {
        update = { status: "failed", result: { ok: false, message: valid.error } };
      } else {
        try {
          const out = await runWriteTool(sb, claimed.tool, valid.data, tz, claimed.preview);
          emit({ type: "tasks_changed" }); // open pages show it right away
          update = {
            status: "approved",
            activity_id: out.activityId ?? null,
            result: { ok: true, message: out.message, task_id: out.task_id, board_id: out.board_id, note_id: out.note_id },
          };
        } catch (e) {
          update = { status: "failed", result: { ok: false, message: (e as Error).message } };
        }
      }
      const { data: final } = await sb.from("actions").update(update).eq("id", id).select("*").single();
      if (final) emit({ type: "action_update", action: final as ActionRow });
    }

    // Continue the conversation once a message has no pending changes left.
    for (const [messageId, conversationId] of touched) {
      const ready = await finalizeMessage(sb, conversationId, messageId);
      if (!ready) continue;

      // Only continue from the latest assistant turn.
      const { data: last } = await sb
        .from("messages")
        .select("id,role,content")
        .eq("conversation_id", conversationId)
        .neq("role", "tool")
        .order("seq", { ascending: false })
        .limit(1)
        .single();
      if (last?.id !== messageId) continue;

      const { data: conv } = await sb.from("conversations").select("model").eq("id", conversationId).single();
      await runAgent({
        sb,
        conversationId,
        modelKey: conv?.model ?? "",
        tz,
        autoApprove: profile?.auto_approve ?? false,
        emit,
      });
    }
  });
}
