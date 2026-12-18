"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUp,
  CalendarCheck,
  CalendarPlus,
  Check,
  FileText,
  ListTodo,
  Loader2,
  Mic,
  Paperclip,
  Search,
  Shapes,
  Sparkles,
  Square,
  Sunrise,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { greeting } from "@/lib/dates";
import { findModel } from "@/lib/ai/models";
import type { ChatEvent, UIMessage } from "@/lib/chat-types";
import type { ActionRow } from "@/lib/types";
import { undoAction } from "@/app/(app)/actions";
import { useTaskEditor } from "@/components/tasks/task-editor";
import { LogoMark } from "@/components/logo-mark";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import {
  ACCEPT,
  ATTACHMENT_BUCKET,
  MAX_FILE_BYTES,
  MAX_FILES,
  fileType,
  formatBytes,
  kindOf,
  type Attachment,
} from "@/lib/attachments";
import { ActionCard } from "./action-card";
import { useDictation } from "./use-dictation";
import { Markdown } from "./markdown";
import { ModelPicker } from "./model-picker";

// The assistant ends a drafted plan with this marker; we hide it and show a button instead.
const PLAN_MARK = /\s*\[\[add-to-planner\]\]\s*$/;
// While streaming, also hide a marker that's only partly arrived.
const PARTIAL_MARK = /\s*\[\[?[a-z-]*\]?\]?\s*$/;
const ADD_PLAN_TEXT = "Add this plan to my planner";

const SUGGESTIONS = [
  { icon: ListTodo, text: "Finish the client proposal by Friday 5pm, high priority, under Work" },
  { icon: CalendarCheck, text: "What's on my plate this week?" },
  { icon: Sunrise, text: "Plan my day" },
  { icon: Sparkles, text: "Gym every Mon, Wed and Fri at 7am" },
];

/** A file picked in the composer, not uploaded yet. */
type PendingFile = { id: string; file: File; name: string; type: string; size: number; preview?: string };

export type ChatViewProps = {
  conversationId: string | null;
  initialMessages: UIMessage[];
  initialActions: ActionRow[];
  modelKey: string;
  available: string[];
  initialPrompt?: string;
  /** A Plan board to send with the first message (opened from the board page). */
  initialBoard?: PendingBoard;
  /** Send `initialPrompt` right away ("Turn into tasks" on a board). */
  autoSend?: boolean;
};

type PendingBoard = { id: string; title: string; items?: string[]; /** Items selected, not counting frames. */ count?: number };

export function ChatView(props: ChatViewProps) {
  const router = useRouter();
  const { openTaskById } = useTaskEditor();

  const [conversationId, setConversationId] = useState(props.conversationId);
  const [messages, setMessages] = useState<UIMessage[]>(props.initialMessages);
  const [actions, setActions] = useState<Record<string, ActionRow>>(() =>
    Object.fromEntries(props.initialActions.map((a) => [a.id, a])),
  );
  const [model, setModel] = useState(props.modelKey);
  const [draft, setDraft] = useState(props.initialPrompt ?? "");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [board, setBoard] = useState<PendingBoard | null>(props.initialBoard ?? null);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dictation = useDictation({
    getText: useCallback(() => draftRef.current, []),
    setText: setDraft,
    onError: setError,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const needsRefresh = useRef(false);
  const failed = useRef(false);

  // ── Streaming ────────────────────────────────
  const handle = useCallback((e: ChatEvent) => {
    switch (e.type) {
      case "conversation":
        setConversationId(e.id);
        window.history.replaceState(null, "", `/chat/${e.id}`);
        needsRefresh.current = true;
        break;
      case "user_saved":
        setMessages((m) => m.map((x) => (x.id === "pending-user" ? { ...x, id: e.id } : x)));
        break;
      case "assistant_start":
        setStreaming("");
        break;
      case "text":
        setStreaming((s) => (s ?? "") + e.delta);
        break;
      case "assistant":
        setStreaming(null);
        setMessages((m) => [...m, e.message]);
        break;
      case "actions":
        setActions((prev) => ({ ...prev, ...Object.fromEntries(e.actions.map((a) => [a.id, a])) }));
        break;
      case "action_update":
        setActions((prev) => ({ ...prev, [e.action.id]: e.action }));
        break;
      case "tasks_changed":
        needsRefresh.current = true;
        break;
      case "error":
        failed.current = true;
        setStreaming(null);
        setError(e.message);
        break;
    }
  }, []);

  const consume = useCallback(
    async (res: Response) => {
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) handle(JSON.parse(line) as ChatEvent);
        }
      }
    },
    [handle],
  );

  const finish = useCallback(() => {
    setBusy(false);
    setStreaming(null);
    // A refresh right after a new chat starts swaps in the saved chat's page, which
    // would wipe the error message. Keep the error on screen; the next send refreshes.
    if (failed.current) {
      failed.current = false;
      return;
    }
    if (needsRefresh.current) {
      needsRefresh.current = false;
      router.refresh();
    }
  }, [router]);

  function addFiles(list: File[]) {
    if (!list.length) return;
    const room = MAX_FILES - files.length;
    const next: PendingFile[] = [];
    for (const file of list) {
      const type = fileType(file.name, file.type);
      if (!kindOf(type)) {
        setError(`"${file.name}" can't be attached. Use images, PDFs or text files.`);
      } else if (file.size > MAX_FILE_BYTES) {
        setError(`"${file.name}" is over ${formatBytes(MAX_FILE_BYTES)}.`);
      } else if (next.length >= room) {
        setError(`You can attach up to ${MAX_FILES} files at once.`);
        break;
      } else {
        next.push({
          id: crypto.randomUUID(),
          file,
          name: file.name || "pasted image",
          type,
          size: file.size,
          preview: kindOf(type) === "image" ? URL.createObjectURL(file) : undefined,
        });
      }
    }
    if (next.length) setFiles((f) => [...f, ...next]);
  }

  function removeFile(id: string) {
    setFiles((f) => {
      const gone = f.find((x) => x.id === id);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return f.filter((x) => x.id !== id);
    });
  }

  /** Uploads the picked files to the user's private folder. */
  async function upload(list: PendingFile[]): Promise<Attachment[]> {
    if (!list.length) return [];
    const sb = createClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) throw new Error("You're signed out. Reload the page and sign in again.");
    return Promise.all(
      list.map(async (f) => {
        const safe = f.name.replace(/[^\w.\- ]+/g, "_").slice(-120) || "file";
        const path = `${user.id}/${crypto.randomUUID()}/${safe}`;
        const { error } = await sb.storage.from(ATTACHMENT_BUCKET).upload(path, f.file, { contentType: f.type });
        if (error) {
          throw new Error(
            /bucket not found/i.test(error.message)
              ? "File storage isn't set up yet. Run supabase/migrations/002_attachments.sql in Supabase."
              : `Couldn't upload "${f.name}": ${error.message}`,
          );
        }
        return { path, name: f.name, type: f.type, size: f.size };
      }),
    );
  }

  async function send(text: string) {
    const t = text.trim();
    const picked = files;
    const pickedBoard = board;
    if ((!t && !picked.length) || busy) return;
    dictation.stop();
    setError(null);
    setDraft("");
    setFiles([]);
    setBoard(null);
    setBusy(true);
    stickToBottom.current = true;
    setMessages((m) => [
      ...m,
      {
        id: "pending-user",
        role: "user",
        text: t,
        callIds: [],
        attachments: picked.map((f) => ({ path: f.id, name: f.name, type: f.type, size: f.size, url: f.preview })),
        board: pickedBoard
          ? {
              id: pickedBoard.id,
              title: pickedBoard.title,
              count: pickedBoard.count ?? pickedBoard.items?.length ?? 0,
              selected: !!pickedBoard.items?.length,
            }
          : undefined,
      },
    ]);
    try {
      let attachments: Attachment[];
      try {
        attachments = await upload(picked);
      } catch (e) {
        // Put everything back so nothing typed or picked is lost.
        setMessages((m) => m.filter((x) => x.id !== "pending-user"));
        setDraft(t);
        setFiles(picked);
        setBoard(pickedBoard);
        throw e;
      }
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          text: t,
          attachments,
          board: pickedBoard ? { id: pickedBoard.id, items: pickedBoard.items } : undefined,
          model,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      await consume(res);
    } catch (e) {
      failed.current = true;
      setError(e instanceof Error ? e.message : "Couldn't reach the server");
    } finally {
      finish();
    }
  }

  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  async function decide(ids: string[], decision: "approve" | "reject") {
    if (!ids.length) return;
    setError(null);
    setBusy(true);
    setDeciding(new Set(ids));
    stickToBottom.current = true;
    try {
      const res = await fetch("/api/chat/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisions: ids.map((id) => ({ id, decision })) }),
      });
      await consume(res);
    } catch (e) {
      failed.current = true;
      setError(e instanceof Error ? e.message : "Couldn't reach the server");
    } finally {
      setDeciding(new Set());
      finish();
    }
  }

  async function undo(a: ActionRow) {
    if (!a.activity_id) return;
    const res = await undoAction(a.activity_id);
    if (res.ok) {
      setActions((prev) => ({ ...prev, [a.id]: { ...a, status: "undone" } }));
      router.refresh();
    } else {
      setError(res.error);
    }
  }

  // "Turn into tasks" on a board opens the chat and sends right away (once).
  const autoSent = useRef(false);
  useEffect(() => {
    if (!props.autoSend || autoSent.current) return;
    const t = setTimeout(() => {
      autoSent.current = true;
      // Drop ?send=1 so a reload doesn't send it again.
      window.history.replaceState(null, "", "/chat");
      void sendRef.current(props.initialPrompt ?? "");
    }, 0);
    return () => clearTimeout(t);
  }, [props.autoSend, props.initialPrompt]);

  // ── Derived ──────────────────────────────────
  const byMessage = useMemo(() => {
    const map = new Map<string, ActionRow[]>();
    for (const a of Object.values(actions)) map.set(a.message_id, [...(map.get(a.message_id) ?? []), a]);
    return map;
  }, [actions]);

  const pendingIds = useMemo(
    () => Object.values(actions).filter((a) => a.status === "pending").map((a) => a.id),
    [actions],
  );

  // ── Scrolling ────────────────────────────────
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current && messages.length > 0) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, actions, error]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const empty = messages.length === 0;
  const lastId = messages.at(-1)?.id;

  return (
    <div className="flex h-full flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-4 md:px-6 md:pt-10">
          {empty ? (
            <Welcome onPick={send} />
          ) : (
            <div className="space-y-6">
              {messages.map((m) =>
                m.role === "user" ? (
                  <UserBubble key={m.id} text={m.text} attachments={m.attachments} board={m.board} />
                ) : (
                  <AssistantTurn
                    key={m.id}
                    message={m}
                    actions={(byMessage.get(m.id) ?? []).sort(
                      (a, b) => m.callIds.indexOf(a.call_id) - m.callIds.indexOf(b.call_id),
                    )}
                    deciding={deciding}
                    onDecide={(id, d) => decide([id], d)}
                    onUndo={undo}
                    onOpen={openTaskById}
                    onAddPlan={m.id === lastId && !busy ? () => send(ADD_PLAN_TEXT) : undefined}
                  />
                ),
              )}
              {streaming !== null && streaming.length > 0 && (
                <div className="flex gap-3">
                  <Avatar />
                  <Markdown text={streaming.replace(PARTIAL_MARK, "")} className="caret min-w-0 flex-1 pt-0.5" />
                </div>
              )}
              {busy && !streaming && <Thinking />}
            </div>
          )}

          {error && (
            <div className="mt-6 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-[14px] text-danger">
              <span className="flex-1">{error}</span>
              <button aria-label="Dismiss" onClick={() => setError(null)}>
                <X className="size-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Approval bar + composer */}
      <div className="shrink-0 px-3 pb-3 md:px-6 md:pb-5">
        <div className="mx-auto w-full max-w-3xl">
          {pendingIds.length > 0 && (
            <div className="animate-in mb-2 flex items-center gap-2 rounded-2xl border border-accent/30 bg-accent-soft px-3 py-2 pl-4">
              <span className="relative mr-1 flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-accent" />
              </span>
              <p className="flex-1 text-[13.5px] font-medium text-accent-soft-foreground">
                <span className="sm:hidden">{pendingIds.length} to approve</span>
                <span className="max-sm:hidden">
                  {pendingIds.length === 1 ? "1 change is" : `${pendingIds.length} changes are`} waiting for your approval
                </span>
              </p>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => decide(pendingIds, "reject")}>
                {pendingIds.length > 1 ? "Reject all" : "Reject"}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => decide(pendingIds, "approve")}>
                <Check /> {pendingIds.length > 1 ? "Approve all" : "Approve"}
              </Button>
            </div>
          )}
          <Composer
            value={draft}
            onChange={setDraft}
            onSend={() => send(draft)}
            busy={busy}
            model={model}
            available={props.available}
            onModel={setModel}
            hasPending={pendingIds.length > 0}
            files={files}
            board={board}
            onRemoveBoard={() => setBoard(null)}
            onAddFiles={addFiles}
            onRemoveFile={removeFile}
            dictation={dictation}
          />
          <p className="mt-2 hidden text-center text-[11.5px] text-subtle-foreground md:block">
            Nothing is saved until you approve it. AI can make mistakes, so check the details.
          </p>
        </div>
      </div>
    </div>
  );
}

// ── Pieces ─────────────────────────────────────

function Avatar() {
  return (
    <div className="mt-0.5 shrink-0">
      <LogoMark size={26} />
    </div>
  );
}

function UserBubble({
  text,
  attachments = [],
  board,
}: {
  text: string;
  attachments?: UIMessage["attachments"];
  board?: UIMessage["board"];
}) {
  const images = attachments.filter((a) => kindOf(a.type) === "image");
  const others = attachments.filter((a) => kindOf(a.type) !== "image");
  return (
    <div className="animate-in flex flex-col items-end gap-1.5">
      {board && (
        <BoardChip
          id={board.id}
          title={board.title}
          detail={board.selected ? `${board.count} selected ${board.count === 1 ? "item" : "items"}` : "Whole board"}
        />
      )}
      {images.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {images.map((a) =>
            a.url ? (
              <a key={a.path} href={a.url} target="_blank" rel="noreferrer" title={a.name}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={a.url}
                  alt={a.name}
                  className="max-h-44 max-w-60 rounded-xl border border-border object-cover"
                />
              </a>
            ) : (
              <FileChip key={a.path} name={a.name} size={a.size} />
            ),
          )}
        </div>
      )}
      {others.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {others.map((a) => (
            <FileChip key={a.path} name={a.name} size={a.size} />
          ))}
        </div>
      )}
      {text && (
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap">
          {text}
        </div>
      )}
    </div>
  );
}

const isRead = (tool: string) => tool.startsWith("list_") || tool.startsWith("read_");

/** "Checked your tasks", "Read your board", "Checked your tasks and boards"… */
function readLabel(tools: string[]) {
  if (tools.includes("read_board")) {
    return tools.includes("list_tasks") ? "Read your board and checked your tasks" : "Read your board";
  }
  const parts = [
    tools.includes("list_tasks") && "tasks",
    tools.includes("list_boards") && "boards",
    tools.includes("list_categories") && "categories",
  ].filter(Boolean);
  return parts.length ? `Checked your ${parts.join(" and ")}` : "Checked your planner";
}

/** A Plan board sent with a message; links back to the board. */
function BoardChip({ id, title, detail, onRemove }: { id: string; title: string; detail: string; onRemove?: () => void }) {
  return (
    <div className="flex h-11 max-w-72 items-center gap-2.5 rounded-xl border border-border bg-card pr-2 pl-2.5">
      <Shapes className="size-4 shrink-0 text-muted-foreground" />
      <Link href={`/plan/${id}`} className="min-w-0 flex-1 leading-tight" title="Open the board">
        <p className="truncate text-[13px] font-medium">{title}</p>
        <p className="text-[11px] text-subtle-foreground">{detail}</p>
      </Link>
      {onRemove && (
        <button
          onClick={onRemove}
          aria-label="Don't send the board"
          className="rounded-md p-0.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function FileChip({ name, size, onRemove }: { name: string; size: number; onRemove?: () => void }) {
  return (
    <div className="flex h-11 max-w-60 items-center gap-2.5 rounded-xl border border-border bg-card pr-2 pl-2.5">
      <FileText className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium">{name}</p>
        <p className="text-[11px] text-subtle-foreground">{formatBytes(size)}</p>
      </div>
      {onRemove && (
        <button
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="rounded-md p-0.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function AssistantTurn({
  message,
  actions,
  deciding,
  onDecide,
  onUndo,
  onOpen,
  onAddPlan,
}: {
  message: UIMessage;
  actions: ActionRow[];
  deciding: Set<string>;
  onDecide: (id: string, d: "approve" | "reject") => void;
  onUndo: (a: ActionRow) => void;
  onOpen: (taskId: string) => void;
  onAddPlan?: () => void;
}) {
  const hasPlan = PLAN_MARK.test(message.text);
  const text = message.text.replace(PLAN_MARK, "");
  const reads = actions.filter((a) => a.status === "auto");
  const writes = actions.filter((a) => a.status !== "auto" && !(a.status === "failed" && !a.preview && isRead(a.tool)));
  if (!text && !writes.length && !reads.length && !message.notice) return null;

  return (
    <div className="animate-in flex gap-3">
      <Avatar />
      <div className="min-w-0 flex-1 space-y-3">
        {reads.length > 0 && (
          <p className="flex items-center gap-1.5 pt-1 text-[12.5px] text-subtle-foreground">
            <Search className="size-3.5" />
            {readLabel(reads.map((r) => r.tool))}
          </p>
        )}
        {text && <Markdown text={text} className="pt-0.5" />}
        {hasPlan && onAddPlan && (
          <Button variant="outline" size="sm" onClick={onAddPlan}>
            <CalendarPlus /> Add to planner
          </Button>
        )}
        {writes.length > 0 && (
          <div className="space-y-2.5">
            {writes.map((a) => (
              <ActionCard
                key={a.id}
                action={a}
                busy={deciding.has(a.id)}
                onDecide={onDecide}
                onUndo={onUndo}
                onOpen={onOpen}
              />
            ))}
          </div>
        )}
        {message.notice && <p className="text-[13px] text-muted-foreground italic">{message.notice}</p>}
        {message.model && (text || writes.length > 0) && (
          <p className="text-[11.5px] text-subtle-foreground">{findModel(message.model).label}</p>
        )}
      </div>
    </div>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-3">
      <Avatar />
      <div className="flex gap-1 pt-1">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 animate-bounce rounded-full bg-subtle-foreground"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

function Welcome({ onPick }: { onPick: (text: string) => void }) {
  const [hello, setHello] = useState("Hello");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- greeting depends on the browser clock
  useEffect(() => setHello(greeting()), []);
  return (
    <div className="flex min-h-[55dvh] flex-col items-center justify-center text-center">
      <LogoMark size={48} />
      <h1 className="mt-5 text-[26px] font-semibold tracking-tight md:text-[30px]">{hello}</h1>
      <p className="mt-1.5 max-w-md text-[15px] leading-relaxed text-muted-foreground">
        Tell me what you need to do and by when. I&apos;ll turn it into tasks you can approve, and keep your
        list and calendar in order.
      </p>
      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map(({ icon: Icon, text }) => (
          <button
            key={text}
            onClick={() => onPick(text)}
            className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-3.5 text-left text-[14px] leading-snug text-muted-foreground shadow-sm transition-all hover:border-accent/40 hover:text-foreground hover:shadow-card"
          >
            <Icon className="mt-0.5 size-4 shrink-0 text-accent" />
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Composer({
  value,
  onChange,
  onSend,
  busy,
  model,
  available,
  onModel,
  hasPending,
  files,
  board,
  onRemoveBoard,
  onAddFiles,
  onRemoveFile,
  dictation,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  model: string;
  available: string[];
  onModel: (k: string) => void;
  hasPending: boolean;
  files: PendingFile[];
  board: PendingBoard | null;
  onRemoveBoard: () => void;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  dictation: ReturnType<typeof useDictation>;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const canSend = (value.trim().length > 0 || files.length > 0) && !busy;

  useEffect(() => {
    // Focus on desktop only, so the phone keyboard doesn't pop up.
    if (window.matchMedia("(pointer: fine)").matches) ref.current?.focus();
  }, []);

  return (
    <div
      className={cn(
        "rounded-3xl border border-border bg-card shadow-card transition-colors focus-within:border-border-strong",
        dragging && "border-accent",
      )}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        onAddFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {(files.length > 0 || board) && (
        <div className="flex flex-wrap gap-2 px-3 pt-3">
          {board && (
            <BoardChip
              id={board.id}
              title={board.title}
              detail={
                board.items?.length
                  ? `${board.count ?? board.items.length} selected ${(board.count ?? board.items.length) === 1 ? "item" : "items"}`
                  : "Whole board"
              }
              onRemove={onRemoveBoard}
            />
          )}
          {files.map((f) =>
            f.preview ? (
              <div key={f.id} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.preview} alt={f.name} className="size-11 rounded-xl border border-border object-cover" />
                <button
                  onClick={() => onRemoveFile(f.id)}
                  aria-label={`Remove ${f.name}`}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background shadow-sm"
                >
                  <X className="size-3" />
                </button>
              </div>
            ) : (
              <FileChip key={f.id} name={f.name} size={f.size} onRemove={() => onRemoveFile(f.id)} />
            ),
          )}
        </div>
      )}
      <textarea
        ref={ref}
        value={value}
        rows={1}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData.files);
          if (pasted.length) {
            e.preventDefault();
            onAddFiles(pasted);
          }
        }}
        onKeyDown={(e) => {
          const touch = window.matchMedia("(pointer: coarse)").matches;
          if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        placeholder={
          dictation.listening
            ? "Listening…"
            : hasPending
              ? "Reply, or approve the changes above…"
              : board
                ? "Ask about this board…"
                : "What do you need to get done?"
        }
        className="field-sizing-content block max-h-48 min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-relaxed placeholder:text-subtle-foreground focus:outline-none"
      />
      <div className="flex items-center gap-1 px-2 pb-2">
        <input
          ref={picker}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            onAddFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <button
          onClick={() => picker.current?.click()}
          aria-label="Attach files"
          title="Attach images, PDFs or text files"
          className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Paperclip className="size-4" />
        </button>
        <ModelPicker value={model} available={available} onChange={onModel} />
        <div className="flex-1" />
        {dictation.supported && (
          <button
            onClick={dictation.listening ? dictation.stop : dictation.start}
            aria-label={dictation.listening ? "Stop voice typing" : "Voice typing"}
            aria-pressed={dictation.listening}
            title={dictation.listening ? "Stop" : "Speak instead of typing"}
            className={cn(
              "flex size-9 items-center justify-center rounded-full transition-colors",
              dictation.listening
                ? "bg-danger-soft text-danger"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {dictation.listening ? <Square className="size-3.5 animate-pulse fill-current" /> : <Mic className="size-[18px]" />}
          </button>
        )}
        <button
          onClick={onSend}
          disabled={!canSend}
          aria-label="Send"
          className={cn(
            "flex size-9 items-center justify-center rounded-full transition-colors",
            canSend ? "bg-accent text-accent-foreground hover:bg-accent-hover" : "bg-muted text-subtle-foreground",
          )}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-[18px]" strokeWidth={2.4} />}
        </button>
      </div>
    </div>
  );
}
