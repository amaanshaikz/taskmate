"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Loader2, Plus, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Category, Task } from "@/lib/types";
import { createTaskAction } from "@/app/(app)/actions";
import { AskAI, useAssistant } from "@/components/chat/assistant";
import { TaskRow } from "./task-row";
import { useTaskEditor } from "./task-editor";

/** Helpers for pages that get all tasks (parents + subtasks) from the server. */
export function useTaskIndex(tasks: Task[], categories: Category[]) {
  return useMemo(() => {
    const categoryById = new Map(categories.map((c) => [c.id, c]));
    const subtasks = new Map<string, { done: number; total: number }>();
    for (const t of tasks) {
      if (!t.parent_id) continue;
      const s = subtasks.get(t.parent_id) ?? { done: 0, total: 0 };
      s.total++;
      if (t.status === "done") s.done++;
      subtasks.set(t.parent_id, s);
    }
    const parents = tasks.filter((t) => !t.parent_id);
    return { categoryById, subtasks, parents };
  }, [tasks, categories]);
}

export function TaskSection({
  title,
  tone,
  tasks,
  index,
  showCategory = true,
  collapsible = false,
  defaultOpen = true,
}: {
  title: string;
  tone?: "danger" | "muted";
  tasks: Task[];
  index: ReturnType<typeof useTaskIndex>;
  showCategory?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!tasks.length) return null;
  return (
    <section className="animate-in">
      <button
        type="button"
        disabled={!collapsible}
        onClick={() => setOpen(!open)}
        className="mb-1 flex w-full items-center gap-1.5 px-3 pt-2 text-left"
      >
        {collapsible && (
          <ChevronRight className={cn("size-4 text-subtle-foreground transition-transform", open && "rotate-90")} />
        )}
        <h2
          className={cn(
            "text-[13px] font-semibold tracking-wide",
            tone === "danger" ? "text-danger" : tone === "muted" ? "text-subtle-foreground" : "text-muted-foreground",
          )}
        >
          {title}
        </h2>
        <span className="text-[12px] text-subtle-foreground tabular-nums">{tasks.length}</span>
      </button>
      {open && (
        <div className="space-y-px">
          {tasks.map((t) => (
            <TaskRow
              key={t.id + t.updated_at}
              task={t}
              category={t.category_id ? index.categoryById.get(t.category_id) : undefined}
              subtaskCount={index.subtasks.get(t.id)}
              showCategory={showCategory}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** One-line "add a task" field. Opens the full editor with the ⤢ button. */
export function QuickAdd({
  placeholder = "Add a task",
  defaults = {},
}: {
  placeholder?: string;
  defaults?: Partial<Pick<Task, "due_at" | "all_day" | "category_id">>;
}) {
  const router = useRouter();
  const { newTask } = useTaskEditor();
  const [title, setTitle] = useState("");
  const [pending, startTransition] = useTransition();

  function add() {
    const t = title.trim();
    if (!t) return newTask(defaults);
    startTransition(async () => {
      const res = await createTaskAction({ title: t, ...defaults });
      if (res.ok) {
        setTitle("");
        router.refresh();
      }
    });
  }

  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-border-strong px-3 py-1.5 transition-colors focus-within:border-solid focus-within:border-accent focus-within:bg-card focus-within:shadow-sm">
      {pending ? (
        <Loader2 className="size-[22px] shrink-0 animate-spin text-accent" />
      ) : (
        <Plus className="size-[22px] shrink-0 text-accent" />
      )}
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") add();
        }}
        placeholder={placeholder}
        className="h-9 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-subtle-foreground focus:outline-none"
      />
      <button
        type="button"
        onClick={() => newTask({ ...defaults })}
        className="shrink-0 rounded-lg px-2 py-1 text-[12.5px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        Details
      </button>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  prompt,
}: {
  icon: React.ElementType;
  title: string;
  body: string;
  prompt?: string;
}) {
  const { ask } = useAssistant();
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Icon className="size-6" />
      </div>
      <h3 className="mt-4 text-[16px] font-semibold">{title}</h3>
      <p className="mt-1 max-w-xs text-[14px] leading-relaxed text-muted-foreground">{body}</p>
      {prompt && (
        <button
          onClick={() => ask(prompt)}
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-xl bg-accent-soft px-4 text-[13.5px] font-medium text-accent-soft-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Sparkles className="size-4" />
          {prompt}
        </button>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  accent,
}: {
  title: string;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  accent?: string;
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4 px-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2.5 text-[26px] leading-tight font-semibold tracking-tight max-md:text-[22px]">
          {accent && <span className="size-3 rounded-full" style={{ background: accent }} />}
          <span className="truncate">{title}</span>
        </h1>
        {subtitle && <p className="mt-1 text-[14px] text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <AskAI title="Open the assistant beside this page" className="h-10 rounded-xl px-3" labelClass="max-sm:hidden" />
        {action}
      </div>
    </div>
  );
}
