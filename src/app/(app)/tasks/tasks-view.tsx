"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CheckSquare, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { BUCKET_LABELS, bucketOf, sortTasks, type Bucket } from "@/lib/dates";
import { categoryHex, type Category, type Task } from "@/lib/types";
import {
  EmptyState,
  PageHeader,
  QuickAdd,
  TaskSection,
  useTaskIndex,
} from "@/components/tasks/task-list";

const ORDER: Bucket[] = ["overdue", "today", "tomorrow", "week", "later", "nodate"];

export function TasksView({
  tasks,
  categories,
  categoryId,
  showDone,
}: {
  tasks: Task[];
  categories: Category[];
  categoryId: string | null;
  showDone: boolean;
}) {
  const index = useTaskIndex(tasks, categories);
  const category = categoryId ? index.categoryById.get(categoryId) : undefined;

  const { buckets, done, openCount } = useMemo(() => {
    const now = new Date();
    const buckets = new Map<Bucket, Task[]>();
    const done: Task[] = [];
    for (const t of index.parents) {
      if (t.status === "done") {
        done.push(t);
        continue;
      }
      const b = bucketOf(t, now);
      buckets.set(b, [...(buckets.get(b) ?? []), t]);
    }
    for (const list of buckets.values()) list.sort(sortTasks);
    done.sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""));
    return { buckets, done, openCount: index.parents.length - done.length };
  }, [index.parents]);

  const qs = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const next = { category: categoryId, done: showDone ? "1" : null, ...patch };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/tasks?${s}` : "/tasks";
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-2 py-6 md:px-8 md:py-10">
        <PageHeader
          title={category?.name ?? "All tasks"}
          accent={category ? categoryHex(category.color) : undefined}
          subtitle={`${openCount} open${showDone ? ` · ${done.length} completed` : ""}`}
          action={
            <Link
              href={qs({ done: showDone ? null : "1" })}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-border bg-card px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {showDone ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              <span className="max-sm:hidden">{showDone ? "Hide completed" : "Show completed"}</span>
            </Link>
          }
        />

        {/* Category filter */}
        <div className="mb-5 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          <FilterChip href={qs({ category: null })} active={!categoryId}>
            All
          </FilterChip>
          {categories.map((c) => (
            <FilterChip key={c.id} href={qs({ category: c.id })} active={categoryId === c.id}>
              <span className="size-2 rounded-full" style={{ background: categoryHex(c.color) }} />
              {c.name}
            </FilterChip>
          ))}
        </div>

        <div className="mb-6 px-1">
          <QuickAdd
            placeholder={category ? `Add a task to ${category.name}` : "Add a task"}
            defaults={category ? { category_id: category.id } : {}}
          />
        </div>

        <div className="space-y-6">
          {ORDER.map((b) => (
            <TaskSection
              key={b}
              title={BUCKET_LABELS[b]}
              tone={b === "overdue" ? "danger" : undefined}
              tasks={buckets.get(b) ?? []}
              index={index}
              showCategory={!category}
            />
          ))}
          {openCount === 0 && (
            <EmptyState
              icon={CheckSquare}
              title={category ? `Nothing in ${category.name}` : "You're all caught up"}
              body="Add a task above, or just tell the assistant what's on your mind."
              prompt={category ? `What should I do next for ${category.name}?` : "Help me plan this week"}
            />
          )}
          {showDone && (
            <TaskSection title="Completed" tone="muted" tasks={done} index={index} showCategory={!category} collapsible />
          )}
        </div>
      </div>
    </div>
  );
}

function FilterChip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        active && "border-foreground bg-foreground text-background hover:bg-foreground hover:text-background",
      )}
    >
      {children}
    </Link>
  );
}
