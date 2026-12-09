"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlignLeft, Check, ListChecks, Repeat, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { dueLabel, isOverdue } from "@/lib/dates";
import { categoryHex, repeatLabel, type Category, type Task } from "@/lib/types";
import { setTaskDoneAction } from "@/app/(app)/actions";
import { PRIORITY_STYLE, useTaskEditor } from "./task-editor";

export function TaskRow({
  task,
  category,
  subtaskCount,
  showCategory = true,
  compact = false,
}: {
  task: Task;
  category?: Category;
  subtaskCount?: { done: number; total: number };
  showCategory?: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const { openTask } = useTaskEditor();
  const [, startTransition] = useTransition();
  const [done, setDone] = useOptimistic(task.status === "done");

  const overdue = !done && isOverdue(task);
  const due = dueLabel(task);
  const ring = task.priority !== "none" ? PRIORITY_STYLE[task.priority].color : undefined;

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    startTransition(async () => {
      setDone(!done);
      await setTaskDoneAction(task.id, !done);
      router.refresh();
    });
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTask(task)}
      onKeyDown={(e) => {
        if (e.key === "Enter") openTask(task);
      }}
      className={cn(
        "group flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70",
        compact ? "py-2" : "py-2.5",
      )}
    >
      <button
        onClick={toggle}
        aria-label={done ? "Mark as not done" : "Mark as done"}
        className={cn(
          "mt-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.75px] border-border-strong transition-all",
          "hover:border-accent hover:bg-accent-soft",
          done && "border-accent bg-accent text-accent-foreground hover:bg-accent",
        )}
        style={!done && ring ? { borderColor: ring } : undefined}
      >
        <Check className={cn("size-3.5 transition-opacity", done ? "opacity-100" : "opacity-0 group-hover:opacity-40")} strokeWidth={3} />
      </button>

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-[15px] leading-snug text-foreground",
            done && "text-subtle-foreground line-through decoration-border-strong",
          )}
        >
          {task.title}
        </p>

        {(due || (showCategory && category) || subtaskCount?.total || task.notes || task.repeat !== "none" || task.source === "ai") && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
            {due && <span className={cn("tabular-nums", overdue && "font-medium text-danger")}>{due}</span>}
            {showCategory && category && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: categoryHex(category.color) }} />
                {category.name}
              </span>
            )}
            {!!subtaskCount?.total && (
              <span className="inline-flex items-center gap-1">
                <ListChecks className="size-3.5" />
                {subtaskCount.done}/{subtaskCount.total}
              </span>
            )}
            {task.repeat !== "none" && (
              <Repeat className="size-3.5" aria-label={repeatLabel(task.repeat, task.repeat_days ?? [])} />
            )}
            {task.notes && <AlignLeft className="size-3.5" aria-label="Has notes" />}
            {task.source === "ai" && <Sparkles className="size-3.5 text-accent/70" aria-label="Added by assistant" />}
          </div>
        )}
      </div>
    </div>
  );
}
