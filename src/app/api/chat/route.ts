import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { rejectPending, runAgent } from "@/lib/ai/agent";
import { findModel } from "@/lib/ai/models";
import { eventStream } from "@/lib/ai/stream";
import { isValidTimeZone, nowLabel } from "@/lib/format";
import { PAGE_NAMES } from "@/lib/chat-types";
import type { ChatEntry } from "@/lib/ai/types";
import { MAX_FILE_BYTES, MAX_FILES, kindOf } from "@/lib/attachments";
import { loadBoardOutline } from "@/lib/ai/boards";
import { readNote } from "@/lib/ai/notes";

export const maxDuration = 120;

const Body = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  text: z.string().trim().max(8000),
  attachments: z
    .array(
      z.object({
        path: z.string().min(1).max(500),
        name: z.string().min(1).max(255),
        type: z.string().refine((t) => kindOf(t) !== null, "Unsupported file type"),
        size: z.number().int().min(0).max(MAX_FILE_BYTES),
      }),
    )
    .max(MAX_FILES)
    .default([]),
  model: z.string(),
  timezone: z.string().optional(),
  /** A Plan board sent along: the whole board, or just the listed items. */
  board: z
    .object({ id: z.uuid(), items: z.array(z.string().min(1).max(64)).max(500).optional() })
    .optional(),
  /** The note open beside the chat, and the text highlighted in it. */
  note: z.object({ id: z.uuid(), selection: z.string().trim().max(8000).optional() }).optional(),
  /** Any other page open beside the chat. */
  page: z.enum(PAGE_NAMES).optional(),
});

export async function POST(req: Request) {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { timezone, attachments } = parsed.data;
  // Files must be in the user's own folder (storage rules enforce this too).
  if (attachments.some((a) => !a.path.startsWith(`${user.id}/`))) {
    return Response.json({ error: "Bad attachment" }, { status: 400 });
  }
  if (!parsed.data.text && !attachments.length) return Response.json({ error: "Empty message" }, { status: 400 });
  const text = parsed.data.text;
  const modelKey = findModel(parsed.data.model).key;

  const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const tz = isValidTimeZone(timezone) ? timezone : (profile?.timezone ?? "UTC");
  if (profile && profile.timezone !== tz) {
    await sb.from("profiles").update({ timezone: tz }).eq("id", user.id);
  }

  // A board sent along is outlined now, so the model sees it as it was when asked.
  let board: Awaited<ReturnType<typeof loadBoardOutline>> = null;
  if (parsed.data.board) {
    board = await loadBoardOutline(sb, parsed.data.board.id, tz, parsed.data.board.items);
    if (!board) return Response.json({ error: "That board no longer exists" }, { status: 404 });
  }
  const selected = !!parsed.data.board?.items?.length;

  let note: Awaited<ReturnType<typeof readNote>> = null;
  if (parsed.data.note) {
    note = await readNote(sb, parsed.data.note.id);
    if (!note) return Response.json({ error: "That note no longer exists" }, { status: 404 });
  }
  const selection = parsed.data.note?.selection || undefined;

  // The model call is not tied to the request, so a reply still gets saved if
  // the page is closed mid-answer.
  return eventStream(async (emit) => {
    let conversationId = parsed.data.conversationId ?? null;

    if (conversationId) {
      await sb.from("conversations").update({ model: modelKey }).eq("id", conversationId);
      // Sending a new message while changes wait = those changes are declined.
      await rejectPending(sb, conversationId, emit);
    } else {
      const label = text || attachments.map((a) => a.name).join(", ");
      const title = label.length > 60 ? label.slice(0, 57).trimEnd() + "…" : label;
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
      ...(attachments.length ? { attachments } : {}),
      ...(board ? { board: { id: board.id, title: board.title, count: board.count, selected } } : {}),
      ...(note ? { note: { id: note.id, title: note.title, ...(selection ? { selection } : {}) } } : {}),
      context:
        `Now: ${nowLabel(tz)}\nCategories: ${categories.map((c) => c.name).join(", ") || "none yet"}` +
        (parsed.data.page ? `\nOpen page: ${parsed.data.page}` : "") +
        (board
          ? `\n<board id="${board.id}" scope="${selected ? "items the user selected" : "whole board"}">\n${board.text}\n</board>`
          : "") +
        (note ? `\n<note id="${note.id}">\n${note.text}\n</note>` : "") +
        (selection ? `\n<selection>\n${selection}\n</selection>` : ""),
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
