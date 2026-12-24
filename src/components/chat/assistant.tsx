"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, Sparkles, SquarePen, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PAGE_NAMES, type SavedChat } from "@/lib/chat-types";
import { Button } from "@/components/ui/button";
import { ChatView, type OpenBoard, type OpenNote } from "./chat-view";

// The one assistant. It's part of the app frame, not of any page, so the conversation
// carries on while you move around: full size on /chat, a side panel everywhere else.
// Pages tell it what's on screen with useAssistantPage.

type OpenPage = { note?: OpenNote; board?: OpenBoard };

type Api = {
  /** The side panel is open. */
  open: boolean;
  /** The current chat, once it has been saved. */
  chatId: string | null;
  show: (open: boolean) => void;
  newChat: () => void;
  /** Opens the panel and asks this for the user. */
  ask: (text: string) => void;
  setPage: React.Dispatch<React.SetStateAction<OpenPage | null>>;
};

/** The chat being shown. A new key starts the chat view afresh. */
type Current = { key: number; id: string | null; chat: SavedChat | "loading" | "gone" | "failed" };

type Internal = {
  current: Current;
  page: OpenPage | null;
  question: string | null;
  onAsked: () => void;
  onStarted: (key: number, id: string) => void;
  openChat: (id: string) => void;
  modelKey: string;
  available: string[];
};

const ApiContext = createContext<Api | null>(null);
const InternalContext = createContext<Internal | null>(null);

export function useAssistant() {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error("useAssistant must be used inside AssistantProvider");
  return ctx;
}

/** Tells the assistant what's open while this page is on screen. Memoize `page`. */
export function useAssistantPage(page: OpenPage) {
  const { setPage } = useAssistant();
  useEffect(() => {
    setPage(page);
    return () => setPage((p) => (p === page ? null : p));
  }, [page, setPage]);
}

const EMPTY: SavedChat = { messages: [], actions: [], model: "" };

// Kept for this browser tab, so reloading carries on with the same chat.
const STORE = "taskmate:assistant";
type Stored = { id: string | null; open: boolean };
function recall(): Stored {
  try {
    return { id: null, open: false, ...(JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Partial<Stored>) };
  } catch {
    return { id: null, open: false };
  }
}
function remember(patch: Partial<Stored>) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ ...recall(), ...patch }));
  } catch {
    // storage blocked: a reload then starts a new chat
  }
}

const isChatPage = (path: string) => path === "/chat" || path.startsWith("/chat/");
/** On small screens the panel covers the page. */
const coversPage = () => window.matchMedia("(max-width: 1023px)").matches;

export function AssistantProvider({
  modelKey,
  available,
  children,
}: {
  modelKey: string;
  available: string[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const urlId = /^\/chat\/([0-9a-f-]{36})$/i.exec(pathname)?.[1] ?? null;
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<OpenPage | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [current, setCurrent] = useState<Current>(() => ({ key: 0, id: urlId, chat: urlId ? "loading" : EMPTY }));
  // The same as `current`, for code that runs later: has another chat been opened since?
  const latest = useRef<{ key: number; id: string | null }>({ key: 0, id: null });
  const begun = useRef(false);

  const set = useCallback((id: string | null, chat: Current["chat"]) => {
    const key = latest.current.key + 1;
    latest.current = { key, id };
    remember({ id });
    setCurrent({ key, id, chat });
    return key;
  }, []);

  const newChat = useCallback(() => {
    set(null, EMPTY);
    if (window.location.pathname.startsWith("/chat/")) window.history.pushState(null, "", "/chat");
  }, [set]);

  const openChat = useCallback(
    async (id: string, quiet = false) => {
      const key = set(id, "loading");
      let chat: Current["chat"];
      try {
        const res = await fetch(`/api/chat/${id}`);
        chat = res.ok ? ((await res.json()) as SavedChat) : res.status === 404 ? "gone" : "failed";
      } catch {
        chat = "failed";
      }
      if (latest.current.key !== key) return;
      if (chat === "gone" && quiet) return newChat();
      setCurrent({ key, id, chat });
    },
    [set, newChat],
  );

  // The address says which chat to show; anywhere else the current one carries on.
  useEffect(() => {
    const t = setTimeout(() => {
      const first = !begun.current;
      begun.current = true;
      const stored = recall();
      if (urlId) {
        if (urlId !== latest.current.id) void openChat(urlId);
      } else if (first && stored.id) void openChat(stored.id, true);
      if (first && stored.open && !coversPage()) setOpen(true);
      // On a phone, going somewhere means wanting to see it.
      if (!first && !isChatPage(pathname) && coversPage()) setOpen(false);
    }, 0);
    return () => clearTimeout(t);
  }, [pathname, urlId, openChat]);

  useEffect(() => {
    if (pathname === "/chat" && current.id) window.history.replaceState(null, "", `/chat/${current.id}`);
  }, [pathname, current.id]);

  const show = useCallback((next: boolean) => {
    setOpen(next);
    remember({ open: next });
  }, []);
  const ask = useCallback(
    (text: string) => {
      setQuestion(text);
      show(true);
    },
    [show],
  );
  const onAsked = useCallback(() => setQuestion(null), []);
  const onStarted = useCallback((key: number, id: string) => {
    if (latest.current.key !== key) return; // another chat was opened meanwhile
    latest.current.id = id;
    remember({ id });
    setCurrent((c) => ({ ...c, id }));
  }, []);

  const api = useMemo<Api>(
    () => ({ open, chatId: current.id, show, newChat, ask, setPage }),
    [open, current.id, show, newChat, ask],
  );
  const internal = useMemo<Internal>(
    () => ({ current, page, question, onAsked, onStarted, openChat, modelKey, available }),
    [current, page, question, onAsked, onStarted, openChat, modelKey, available],
  );

  return (
    <ApiContext.Provider value={api}>
      <InternalContext.Provider value={internal}>{children}</InternalContext.Provider>
    </ApiContext.Provider>
  );
}

/** The app's main area: the page, with the assistant beside it, or the assistant alone on /chat. */
export function AssistantLayout({ children }: { children: React.ReactNode }) {
  const full = isChatPage(usePathname());
  return (
    <main className="relative flex min-h-0 flex-1">
      <div className={cn("@container/page relative min-w-0 flex-1", full && "hidden")}>{children}</div>
      <Panel full={full} />
    </main>
  );
}

const iconButton =
  "flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground";

function Panel({ full }: { full: boolean }) {
  const { open, show, newChat } = useAssistant();
  const { current, page, question, onAsked, onStarted, openChat, modelKey, available } = useContext(InternalContext)!;
  const pathname = usePathname();
  const { key, id, chat } = current;
  const pageName = PAGE_NAMES.find((n) => pathname === `/${n.toLowerCase()}`);

  return (
    // Always here, only hidden while closed, so a reply or a card waiting for approval is never lost.
    <aside
      data-assistant
      aria-label="Assistant"
      className={cn(
        "flex min-w-0 flex-col bg-background",
        full
          ? "flex-1"
          : "border-l border-border max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:border-l-0 lg:w-[400px] lg:shrink-0",
        !full && !open && "hidden",
      )}
    >
      {!full && (
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border pr-2 pl-4">
          <span className="flex-1 text-[13.5px] font-semibold">Assistant</span>
          <button type="button" onClick={newChat} aria-label="New chat" title="New chat" className={iconButton}>
            <SquarePen className="size-4" />
          </button>
          <button type="button" onClick={() => show(false)} aria-label="Close assistant" title="Close" className={iconButton}>
            <X className="size-4" />
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {typeof chat === "object" ? (
          <ChatView
            key={key}
            conversationId={id}
            initialMessages={chat.messages}
            initialActions={chat.actions}
            modelKey={chat.model || modelKey}
            available={available}
            full={full}
            visible={full || open}
            note={page?.note}
            board={page?.board}
            pageName={pageName}
            ask={question}
            onAsked={onAsked}
            onStarted={(started) => onStarted(key, started)}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[14px] text-muted-foreground">
            {chat === "loading" ? (
              <Loader2 className="size-5 animate-spin" aria-label="Loading chat" />
            ) : (
              <>
                <p>{chat === "gone" ? "This chat was deleted." : "Couldn't open this chat."}</p>
                <div className="flex gap-2">
                  {chat === "failed" && id && (
                    <Button variant="outline" size="sm" onClick={() => openChat(id)}>
                      Try again
                    </Button>
                  )}
                  <Button size="sm" onClick={newChat}>
                    New chat
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

/** Opens and closes the assistant beside the page. */
export function AskAI({ title, className, labelClass }: { title: string; className?: string; labelClass?: string }) {
  const { open, show } = useAssistant();
  return (
    <button
      type="button"
      onClick={() => show(!open)}
      aria-pressed={open}
      aria-label="Ask AI"
      title={title}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium",
        open ? "bg-accent text-accent-foreground" : "bg-accent-soft text-accent-soft-foreground hover:bg-border",
        className,
      )}
    >
      <Sparkles className="size-4" />
      <span className={labelClass}>Ask AI</span>
    </button>
  );
}
