"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import { DropdownMenu } from "radix-ui";
import {
  CalendarDays,
  CheckSquare,
  MessageSquare,
  MoreHorizontal,
  NotebookPen,
  Plus,
  Settings,
  Shapes,
  SquarePen,
  Sun,
  Trash2,
} from "lucide-react";
import { differenceInCalendarDays } from "date-fns";
import { cn } from "@/lib/utils";
import { categoryHex, type Category, type Conversation, type Task } from "@/lib/types";
import { deleteConversationAction } from "@/app/(app)/actions";
import { useAssistant } from "@/components/chat/assistant";
import { LogoMark } from "@/components/logo-mark";
import { ThemeToggle } from "./theme-toggle";

export type SidebarProps = {
  email: string;
  categories: Category[];
  conversations: Conversation[];
  openTasks: Pick<Task, "id" | "due_at" | "all_day" | "category_id">[];
  onNavigate?: () => void;
};

function NavItem({
  href,
  icon: Icon,
  label,
  active,
  count,
  countTone,
  onNavigate,
}: {
  href: string;
  icon: React.ElementType;
  label: string;
  active: boolean;
  count?: number;
  countTone?: "danger";
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className={cn(
        "group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[14px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        active && "bg-card text-foreground shadow-sm ring-1 ring-border hover:bg-card",
      )}
    >
      <Icon className={cn("size-[18px]", active && "text-accent")} />
      <span className="flex-1 truncate">{label}</span>
      {!!count && (
        <span
          className={cn(
            "min-w-5 rounded-full px-1.5 text-center text-[12px] font-medium tabular-nums",
            countTone === "danger" ? "bg-danger-soft text-danger" : "text-subtle-foreground",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

function SectionLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mt-5 mb-1 flex items-center justify-between px-2.5">
      <span className="text-[11px] font-semibold tracking-wider text-subtle-foreground uppercase">{children}</span>
      {action}
    </div>
  );
}

export function Sidebar({ email, categories, conversations, openTasks, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { chatId, newChat } = useAssistant();
  const [, startTransition] = useTransition();
  const activeCategory = pathname === "/tasks" ? search.get("category") : null;

  const counts = useMemo(() => {
    const now = new Date();
    let today = 0;
    let overdue = 0;
    const byCategory = new Map<string, number>();
    for (const t of openTasks) {
      if (t.category_id) byCategory.set(t.category_id, (byCategory.get(t.category_id) ?? 0) + 1);
      if (!t.due_at) continue;
      const d = differenceInCalendarDays(new Date(t.due_at), now);
      if (d < 0) overdue++;
      if (d <= 0) today++;
    }
    return { today, overdue, all: openTasks.length, byCategory };
  }, [openTasks]);

  function removeChat(id: string) {
    startTransition(async () => {
      await deleteConversationAction(id);
      if (chatId === id) newChat();
    });
  }

  return (
    <div className="flex h-full w-full flex-col">
      {/* Brand + new chat */}
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <LogoMark size={28} />
        <span className="text-[15px] font-semibold tracking-tight">Taskmate</span>
        <Link
          href="/chat"
          onClick={() => {
            newChat();
            onNavigate?.();
          }}
          title="New chat"
          aria-label="New chat"
          className="ml-auto flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <SquarePen className="size-[18px]" />
        </Link>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {/* Assistant: the current chat, full size */}
        <NavItem
          href={chatId ? `/chat/${chatId}` : "/chat"}
          icon={MessageSquare}
          label="Assistant"
          active={pathname.startsWith("/chat")}
          onNavigate={onNavigate}
        />

        {conversations.length > 0 && (
          <>
            <SectionLabel>Recent chats</SectionLabel>
            <div className="space-y-px">
              {conversations.slice(0, 12).map((c) => {
                const active = pathname === `/chat/${c.id}`;
                return (
                  <div key={c.id} className="group relative">
                    <Link
                      href={`/chat/${c.id}`}
                      onClick={onNavigate}
                      className={cn(
                        "flex h-8 items-center rounded-lg pr-8 pl-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                        active && "bg-muted text-foreground",
                      )}
                    >
                      <span className="truncate">{c.title}</span>
                    </Link>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          aria-label="Chat options"
                          className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-md text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-border hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 max-md:opacity-100"
                        >
                          <MoreHorizontal className="size-4" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="start"
                          sideOffset={4}
                          className="z-50 min-w-36 rounded-xl border border-border bg-card p-1 shadow-card"
                        >
                          <DropdownMenu.Item
                            onSelect={() => removeChat(c.id)}
                            className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-danger outline-none data-highlighted:bg-danger-soft"
                          >
                            <Trash2 className="size-4" /> Delete chat
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Pages */}
        <SectionLabel>Workspace</SectionLabel>
        <div className="space-y-px">
          <NavItem
            href="/today"
            icon={Sun}
            label="Today"
            active={pathname === "/today"}
            count={counts.today}
            countTone={counts.overdue ? "danger" : undefined}
            onNavigate={onNavigate}
          />
          <NavItem
            href="/tasks"
            icon={CheckSquare}
            label="All tasks"
            active={pathname === "/tasks" && !activeCategory}
            count={counts.all}
            onNavigate={onNavigate}
          />
          <NavItem
            href="/calendar"
            icon={CalendarDays}
            label="Calendar"
            active={pathname === "/calendar"}
            onNavigate={onNavigate}
          />
          <NavItem
            href="/plan"
            icon={Shapes}
            label="Plan"
            active={pathname === "/plan" || pathname.startsWith("/plan/")}
            onNavigate={onNavigate}
          />
          <NavItem
            href="/notes"
            icon={NotebookPen}
            label="Notes"
            active={pathname === "/notes" || pathname.startsWith("/notes/")}
            onNavigate={onNavigate}
          />
        </div>

        <SectionLabel
          action={
            <Link
              href="/settings#categories"
              onClick={onNavigate}
              aria-label="Manage categories"
              title="Manage categories"
              className="flex size-5 items-center justify-center rounded text-subtle-foreground hover:bg-muted hover:text-foreground"
            >
              <Plus className="size-3.5" />
            </Link>
          }
        >
          Categories
        </SectionLabel>
        <div className="space-y-px">
          {categories.map((c) => {
            const active = activeCategory === c.id;
            const count = counts.byCategory.get(c.id);
            return (
              <Link
                key={c.id}
                href={`/tasks?category=${c.id}`}
                onClick={onNavigate}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                  active && "bg-card text-foreground shadow-sm ring-1 ring-border hover:bg-card",
                )}
              >
                <span className="size-2.5 rounded-full" style={{ background: categoryHex(c.color) }} />
                <span className="flex-1 truncate">{c.name}</span>
                {!!count && <span className="text-[12px] text-subtle-foreground tabular-nums">{count}</span>}
              </Link>
            );
          })}
          {categories.length === 0 && (
            <p className="px-2.5 py-1 text-[13px] text-subtle-foreground">No categories yet</p>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-border px-2.5 pt-2.5 pb-3">
        <NavItem
          href="/settings"
          icon={Settings}
          label="Settings"
          active={pathname === "/settings"}
          onNavigate={onNavigate}
        />
        <div className="mt-2 flex items-center gap-2 px-1">
          <span className="min-w-0 flex-1 truncate text-[12px] text-subtle-foreground" title={email}>
            {email}
          </span>
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}
