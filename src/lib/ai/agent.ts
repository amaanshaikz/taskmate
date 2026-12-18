import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import type { ChatEvent, UIMessage } from "@/lib/chat-types";
import type { ActionRow } from "@/lib/types";
import { ATTACHMENT_BUCKET } from "@/lib/attachments";
import { resolveModel } from "./registry";
import { READ_TOOLS, TOOL_SPECS, buildPreview, runReadTool, runWriteTool, validateInput } from "./tools";
import type { ChatEntry, ToolResult } from "./types";

// The agent loop.
//
//   model turn → read tools run at once → write tools become "pending" actions
//   → the loop STOPS and waits for Approve / Reject in the UI
//   → /api/chat/decide records the decisions and calls continueAgent()
//
// Nothing changes in the database until the user approves (unless they turned
// on auto-approve in Settings).

const MAX_STEPS = 8;

export const SYSTEM_PROMPT = `You are Taskmate, a personal planning assistant built into the user's to-do and calendar app. You help them capture tasks, plan their day and week, and keep their work in check.

How you work:
- Use the tools to read and change tasks. Only say something was changed after a tool result confirms it.
- Every change you make (create, edit, complete, delete, new category) is shown to the user as a card with Approve and Reject buttons. After proposing changes, reply with at most one short line, since the card shows the details.

Act or discuss — decide this first for every message:
- Act: the user clearly tells you to change something ("add…", "remind me to…", "move X to Friday", "mark it done", "delete…", or a plain task like "dentist Tuesday 3pm"). Call the tools right away; don't ask "should I add this?" first, because the card already asks.
- Discuss: the user is thinking out loud, asking for advice or opinions, or wants help planning ("help me plan my day", "what should I focus on?", "is this realistic?", "how do I fit everything in?"). Don't change anything yet. Read their tasks if useful, then reply in text: give your opinion, or draft a plan as a short list with times. Keep refining it as they push back.
- When you've drafted a plan or suggested tasks they could add, end that message with the exact line [[add-to-planner]] on its own. The app hides it and shows an "Add to planner" button. Don't also ask "want me to add these?" in words.
- When they then agree ("ok", "add it", "lock it in", "looks good", or tap the button, which sends "Add this plan to my planner"), create everything from the latest version of the plan in one go: new tasks for new items, updates for tasks that already exist (don't duplicate them).
- If you're unsure which one they want, discuss.
- If a tool result says the user declined, accept it and don't propose it again unless they ask.
- To change, complete or delete an existing task, call list_tasks first to get its id, unless you already have the id from this conversation.
- If something that matters is ambiguous (which task, which day), ask one short question instead of guessing. Otherwise use sensible defaults: "by Friday" means Friday 17:00; "morning" 09:00; "afternoon" 14:00; "evening" 18:00; a date without a time is an all-day task.
- Put the extra details the user gives into notes, and steps or checklists into subtasks. Pick the category that fits from the user's categories; only invent a new one when the user names one.
- The user may attach files: screenshots (a timetable, a chat, a whiteboard), PDFs (a syllabus, an exam schedule) or text files. Read them carefully and use the dates, times and items in them. The act-or-discuss rule still applies: "add everything from this" means act; "what do you make of this?" means discuss. Messages may be typed by voice, so forgive odd wording.
- Plan boards: the user lays out plans on whiteboards (the Plan page). A <board> block in the <context> is the board, or the part of it, that they sent with that message. Otherwise use list_boards and read_board when they mention a board. On boards, an arrow A → B means B comes after A (or A leads to B), a decision asks a question and its arrow labels are the answers, and a frame groups related items (its name is often a time like "This week", or a topic). Task cards are tasks that already exist.
- Turning board items into tasks ("turn these into tasks", "make tasks from my board"): that's acting. Make one task per item that is something to do; skip headings, questions and decisions, but use them as context. Don't duplicate task cards or tasks that already exist (check list_tasks if unsure). When a frame is named after a time ("Today", "This week", "Monday", "Next sprint", "Before launch"), give its items due dates within that time, spaced in arrow order (e.g. This week: spread them over the remaining weekdays). Frames named after a topic suggest the category. Items with no timing clue get no due date; don't ask about each one. Don't repeat the board name or the arrows in the notes; only add notes that help do the task.
- Drawing on boards (draw_on_board): when the user asks you to draw, map out, sketch, lay out or brainstorm something on a board ("draw my signup flow", "map out the launch", "put these ideas on my board"), that's acting. Use the attached board, or the one they name; if none, make a new board. Use arrows for order and cause ("A → B"), a decision with Yes/No labelled arrows for questions, notes without arrows for brainstorms and lists, and task cards for their existing tasks. Keep each item to a few words. Draw only what's new: don't redraw what's already on the board. You can't move, edit or delete existing board items; if asked, say they can do that on the board (Tidy up straightens a messy selection).
- Times: always write ISO 8601 with the user's UTC offset. The <context> block in the latest user message has the current date, time and timezone.

Style: warm, brief and easy to scan. Use short bullet lists when listing several tasks, with the due time. No headings for short answers.`;

type Emit = (e: ChatEvent) => void;

export type AgentContext = {
  sb: Supabase;
  conversationId: string;
  modelKey: string;
  tz: string;
  autoApprove: boolean;
  emit: Emit;
  signal?: AbortSignal;
};

export async function loadHistory(sb: Supabase, conversationId: string): Promise<ChatEntry[]> {
  const { data, error } = await sb
    .from("messages")
    .select("content")
    .eq("conversation_id", conversationId)
    .order("seq");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.content as ChatEntry);
}

/** Downloads attached files not loaded yet into `files` (base64, by path). */
async function loadFiles(sb: Supabase, history: ChatEntry[], files: Record<string, string>) {
  const paths = history.flatMap((e) => (e.role === "user" ? (e.attachments ?? []).map((a) => a.path) : []));
  await Promise.all(
    paths
      .filter((p) => !(p in files))
      .map(async (p) => {
        const { data } = await sb.storage.from(ATTACHMENT_BUCKET).download(p);
        files[p] = data ? Buffer.from(await data.arrayBuffer()).toString("base64") : "";
      }),
  );
}

export function toUIMessage(id: string, entry: ChatEntry, notice?: string): UIMessage | null {
  if (entry.role === "user") {
    return { id, role: "user", text: entry.text, callIds: [], attachments: entry.attachments, board: entry.board };
  }
  if (entry.role === "assistant") {
    return {
      id,
      role: "assistant",
      text: entry.text,
      model: entry.model,
      callIds: entry.toolCalls.map((c) => c.id),
      notice:
        notice ??
        (entry.stop === "refusal"
          ? "The model declined to answer this one."
          : entry.stop === "max_tokens"
            ? "The reply was cut off. Try asking for less at once."
            : undefined),
    };
  }
  return null;
}

/** Turns decided actions into the tool-result message the model sees next. */
function resultFor(a: ActionRow): ToolResult {
  const output =
    a.status === "rejected"
      ? a.result?.message ?? "The user declined this change."
      : a.status === "approved"
        ? `Approved by the user and done. ${a.result?.message ?? ""}`.trim()
        : a.result?.message ?? "";
  return { callId: a.call_id, name: a.tool, output, isError: a.status === "failed" };
}

/**
 * If every action of an assistant message is decided, store the tool-result
 * message. Returns false while any action is still pending.
 */
export async function finalizeMessage(sb: Supabase, conversationId: string, messageId: string) {
  const { data: actions } = await sb
    .from("actions")
    .select("*")
    .eq("message_id", messageId)
    .order("seq");
  const rows = (actions ?? []) as ActionRow[];
  if (rows.some((a) => a.status === "pending")) return false;

  const { data: existing } = await sb
    .from("messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq("role", "tool")
    .contains("content", { forMessage: messageId })
    .maybeSingle();
  if (existing) return true;

  const { data: msg } = await sb.from("messages").select("content").eq("id", messageId).single();
  const provider = (msg?.content as { provider?: string })?.provider ?? "anthropic";

  const entry: ChatEntry & { forMessage: string } = {
    role: "tool",
    provider,
    results: rows.map(resultFor),
    forMessage: messageId,
  };
  await sb.from("messages").insert({ conversation_id: conversationId, role: "tool", content: entry });
  return true;
}

/** Rejects anything still waiting (used when the user sends a new message instead). */
export async function rejectPending(sb: Supabase, conversationId: string, emit: Emit) {
  const { data } = await sb
    .from("actions")
    .update({
      status: "rejected",
      decided_at: new Date().toISOString(),
      result: { ok: false, message: "The user moved on without approving this change." },
    })
    .eq("conversation_id", conversationId)
    .eq("status", "pending")
    .select("*");
  const rows = (data ?? []) as ActionRow[];
  for (const a of rows) emit({ type: "action_update", action: a });
  for (const id of new Set(rows.map((a) => a.message_id))) {
    await finalizeMessage(sb, conversationId, id);
  }
}

/** Runs model turns until it finishes, or until changes need approval. */
export async function runAgent(ctx: AgentContext) {
  const { sb, conversationId, modelKey, tz, autoApprove, emit } = ctx;
  const { option, adapter } = resolveModel(modelKey);
  if (!adapter.isConfigured()) {
    throw new Error(`${option.providerLabel} isn't set up yet. Add its API key to .env.local and restart.`);
  }

  const files: Record<string, string> = {};
  for (let step = 0; step < MAX_STEPS; step++) {
    const history = await loadHistory(sb, conversationId);
    await loadFiles(sb, history, files);

    emit({ type: "assistant_start" });
    const turn = await adapter.runTurn({
      model: option.model,
      system: SYSTEM_PROMPT,
      history,
      tools: TOOL_SPECS,
      files,
      onText: (delta) => emit({ type: "text", delta }),
      signal: ctx.signal,
    });

    const entry: ChatEntry = {
      role: "assistant",
      text: turn.text,
      toolCalls: turn.toolCalls,
      provider: adapter.id,
      model: option.key,
      raw: turn.raw,
      stop: turn.stop,
    };
    const { data: saved, error } = await sb
      .from("messages")
      .insert({ conversation_id: conversationId, role: "assistant", content: entry })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    emit({ type: "assistant", message: toUIMessage(saved.id, entry)! });

    if (!turn.toolCalls.length) break;

    // Turn each tool call into an action row.
    const rows: Omit<ActionRow, "id">[] = [];
    let changed = false;
    for (const call of turn.toolCalls) {
      const base = { message_id: saved.id, call_id: call.id, tool: call.name, input: call.input, activity_id: null };
      const valid = validateInput(call.name, call.input);
      if (!valid.ok) {
        rows.push({ ...base, preview: null, status: "failed", result: { ok: false, message: `Invalid input: ${valid.error}` } });
        continue;
      }
      if (READ_TOOLS.has(call.name)) {
        try {
          const out = await runReadTool(sb, call.name, valid.data, tz);
          rows.push({ ...base, preview: null, status: "auto", result: { ok: true, message: out } });
        } catch (e) {
          rows.push({ ...base, preview: null, status: "failed", result: { ok: false, message: (e as Error).message } });
        }
        continue;
      }
      let preview;
      try {
        preview = await buildPreview(sb, call.name, valid.data, tz);
      } catch (e) {
        rows.push({ ...base, preview: null, status: "failed", result: { ok: false, message: (e as Error).message } });
        continue;
      }
      if (autoApprove) {
        try {
          const out = await runWriteTool(sb, call.name, valid.data, tz);
          changed = true;
          rows.push({
            ...base,
            preview,
            status: "approved",
            activity_id: out.activityId ?? null,
            result: { ok: true, message: out.message, task_id: out.task_id, board_id: out.board_id },
          });
        } catch (e) {
          rows.push({ ...base, preview, status: "failed", result: { ok: false, message: (e as Error).message } });
        }
      } else {
        rows.push({ ...base, preview, status: "pending", result: null });
      }
    }

    const { data: inserted, error: insErr } = await sb
      .from("actions")
      .insert(rows.map((r) => ({ ...r, conversation_id: conversationId })))
      .select("*");
    if (insErr) throw new Error(insErr.message);
    const ordered = ((inserted ?? []) as (ActionRow & { seq: number })[]).sort((a, b) => a.seq - b.seq);
    emit({ type: "actions", actions: ordered });
    if (changed) emit({ type: "tasks_changed" });

    if (rows.some((r) => r.status === "pending")) {
      emit({ type: "awaiting_approval" });
      return;
    }
    await finalizeMessage(sb, conversationId, saved.id);
  }
}
