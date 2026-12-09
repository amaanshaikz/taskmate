"use client";

import { useMemo } from "react";
import { Sun } from "lucide-react";
import { differenceInCalendarDays, format, startOfDay } from "date-fns";
import type { Category, Task } from "@/lib/types";
import { sortTasks } from "@/lib/dates";
import {
  EmptyState,
  PageHeader,
  QuickAdd,
  TaskSection,
  useTaskIndex,
} from "@/components/tasks/task-list";

export function TodayView({ tasks, categories }: { tasks: Task[]; categories: Category[] }) {
  const index = useTaskIndex(tasks, categories);

  const groups = useMemo(() => {
    const now = new Date();
    const overdue: Task[] = [];
    const today: Task[] = [];
    const tomorrow: Task[] = [];
    const doneToday: Task[] = [];
    for (const t of index.parents) {
      if (t.status === "done") {
        if (t.completed_at && differenceInCalendarDays(new Date(t.completed_at), now) === 0) doneToday.push(t);
        continue;
      }
      if (!t.due_at) continue;
      const d = differenceInCalendarDays(new Date(t.due_at), now);
      if (d < 0) overdue.push(t);
      else if (d === 0) today.push(t);
      else if (d === 1) tomorrow.push(t);
    }
    // All-day items first, then by time.
    const byTime = (a: Task, b: Task) => Number(b.all_day) - Number(a.all_day) || sortTasks(a, b);
    return {
      overdue: overdue.sort(sortTasks),
      today: today.sort(byTime),
      tomorrow: tomorrow.sort(byTime),
      doneToday,
    };
  }, [index.parents]);

  const now = new Date();
  const open = groups.overdue.length + groups.today.length;
  const summary =
    open === 0
      ? "Nothing due. Enjoy the breathing room."
      : `${open} to do${groups.overdue.length ? ` · ${groups.overdue.length} overdue` : ""}${
          groups.doneToday.length ? ` · ${groups.doneToday.length} done` : ""
        }`;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-2 py-6 md:px-8 md:py-10">
        <PageHeader title="Today" subtitle={`${format(now, "EEEE, MMMM d")} · ${summary}`} />

        <div className="mb-6 px-1">
          <QuickAdd
            placeholder="Add a task for today"
            defaults={{ due_at: startOfDay(now).toISOString(), all_day: true }}
          />
        </div>

        <div className="space-y-6">
          <TaskSection title="Overdue" tone="danger" tasks={groups.overdue} index={index} />
          <TaskSection title="Today" tasks={groups.today} index={index} />
          {open === 0 && (
            <EmptyState
              icon={Sun}
              title="A clear day"
              body="Nothing is due today. Add something above, or let the assistant help you plan."
              prompt="Plan my day"
            />
          )}
          <TaskSection title="Tomorrow" tone="muted" tasks={groups.tomorrow} index={index} collapsible />
          <TaskSection
            title="Completed today"
            tone="muted"
            tasks={groups.doneToday}
            index={index}
            collapsible
            defaultOpen={false}
          />
        </div>
      </div>
    </div>
  );
}
