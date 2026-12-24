"use client";

import { useMemo, useState } from "react";
import {
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { isOverdue, sortTasks } from "@/lib/dates";
import { categoryHex, type Category, type Task } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { AskAI } from "@/components/chat/assistant";
import { TaskRow } from "@/components/tasks/task-row";
import { EmptyState } from "@/components/tasks/task-list";
import { useTaskEditor } from "@/components/tasks/task-editor";

const WEEK = { weekStartsOn: 1 as const };
const dayKey = (d: Date) => format(d, "yyyy-MM-dd");

export function CalendarView({ tasks, categories }: { tasks: Task[]; categories: Category[] }) {
  const { openTask, newTask } = useTaskEditor();
  const [view, setView] = useState<"month" | "week">("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [selected, setSelected] = useState(() => startOfDay(new Date()));

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const byDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      const k = dayKey(new Date(t.due_at!));
      map.set(k, [...(map.get(k) ?? []), t]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || Number(b.all_day) - Number(a.all_day) || sortTasks(a, b));
    }
    return map;
  }, [tasks]);

  const days = useMemo(() => {
    if (view === "week") {
      return eachDayOfInterval({ start: startOfWeek(cursor, WEEK), end: endOfWeek(cursor, WEEK) });
    }
    return eachDayOfInterval({
      start: startOfWeek(startOfMonth(cursor), WEEK),
      end: endOfWeek(endOfMonth(cursor), WEEK),
    });
  }, [view, cursor]);

  const step = (dir: 1 | -1) => setCursor((c) => (view === "month" ? addMonths(c, dir) : addWeeks(c, dir)));
  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelected(startOfDay(now));
  };

  const title =
    view === "month"
      ? format(cursor, "MMMM yyyy")
      : `${format(days[0], "MMM d")} – ${format(days[6], isSameMonth(days[0], days[6]) ? "d, yyyy" : "MMM d, yyyy")}`;

  const selectedTasks = byDay.get(dayKey(selected)) ?? [];
  const weekdayNames = days.slice(0, 7).map((d) => format(d, "EEE"));

  return (
    <div className="flex h-full flex-col overflow-y-auto @min-[1000px]/page:flex-row @min-[1000px]/page:overflow-hidden">
      {/* Calendar */}
      <div className="flex min-w-0 flex-1 flex-col px-3 py-5 md:px-6 md:py-8 @min-[1000px]/page:overflow-y-auto">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-[22px] font-semibold tracking-tight md:text-[26px]">{title}</h1>
          <div className="inline-flex rounded-xl border border-border bg-muted/60 p-0.5">
            {(["month", "week"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cn(
                  "h-8 rounded-[10px] px-3 text-[13px] font-medium text-muted-foreground capitalize",
                  view === v && "bg-card text-foreground shadow-sm",
                )}
              >
                {v}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={goToday}>
              Today
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => step(-1)} aria-label="Previous">
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => step(1)} aria-label="Next">
              <ChevronRight />
            </Button>
          </div>
          <AskAI title="Open the assistant beside this page" />
        </div>

        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <div className="grid grid-cols-7 border-b border-border bg-muted/40">
            {weekdayNames.map((n) => (
              <div key={n} className="py-2 text-center text-[11.5px] font-semibold tracking-wide text-subtle-foreground uppercase">
                <span className="max-sm:hidden">{n}</span>
                <span className="sm:hidden">{n.slice(0, 1)}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {days.map((day, i) => {
              const list = byDay.get(dayKey(day)) ?? [];
              const inMonth = view === "week" || isSameMonth(day, cursor);
              const isSel = isSameDay(day, selected);
              const max = view === "week" ? 8 : 3;
              return (
                <div
                  key={day.toISOString()}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(startOfDay(day))}
                  onDoubleClick={() => newTask({ due_at: startOfDay(day).toISOString(), all_day: true })}
                  onKeyDown={(e) => e.key === "Enter" && setSelected(startOfDay(day))}
                  className={cn(
                    "group relative cursor-pointer border-border p-1.5 text-left transition-colors hover:bg-muted/50",
                    i % 7 !== 6 && "border-r",
                    i < days.length - 7 && "border-b",
                    view === "month" ? "min-h-16 md:min-h-[7.5rem]" : "min-h-40 md:min-h-[24rem]",
                    !inMonth && "bg-muted/30",
                    isSel && "bg-accent-soft/50 hover:bg-accent-soft/60",
                  )}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className={cn(
                        "flex size-7 items-center justify-center rounded-full text-[13px] tabular-nums",
                        !inMonth && "text-subtle-foreground",
                        isToday(day) && "bg-accent font-semibold text-accent-foreground",
                        isSel && !isToday(day) && "font-semibold text-accent",
                      )}
                    >
                      {format(day, "d")}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        newTask({ due_at: startOfDay(day).toISOString(), all_day: true });
                      }}
                      aria-label={`Add task on ${format(day, "MMM d")}`}
                      className="hidden size-6 items-center justify-center rounded-md text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-border hover:text-foreground md:flex"
                    >
                      <Plus className="size-4" />
                    </button>
                  </div>

                  {/* Phone: dots */}
                  <div className="flex flex-wrap gap-1 px-1 md:hidden">
                    {list.slice(0, 4).map((t) => (
                      <span
                        key={t.id}
                        className={cn("size-1.5 rounded-full", t.status === "done" && "opacity-30")}
                        style={{ background: categoryHex(categoryById.get(t.category_id ?? "")?.color) }}
                      />
                    ))}
                  </div>

                  {/* Desktop: chips */}
                  <div className="hidden space-y-1 md:block">
                    {list.slice(0, max).map((t) => (
                      <Chip
                        key={t.id}
                        task={t}
                        color={categoryHex(categoryById.get(t.category_id ?? "")?.color)}
                        onOpen={() => openTask(t)}
                      />
                    ))}
                    {list.length > max && (
                      <p className="px-1.5 text-[11.5px] font-medium text-muted-foreground">+{list.length - max} more</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className="mt-3 hidden px-1 text-[12px] text-subtle-foreground md:block">
          Tip: double-click a day to add a task on it.
        </p>
      </div>

      {/* Selected day */}
      <aside className="mx-auto w-full max-w-3xl shrink-0 border-border px-2 pb-8 md:px-5 @min-[1000px]/page:mx-0 @min-[1000px]/page:w-[320px] @min-[1000px]/page:max-w-none @min-[1000px]/page:overflow-y-auto @min-[1000px]/page:border-l @min-[1000px]/page:bg-sidebar @min-[1000px]/page:px-3 @min-[1000px]/page:py-8">
        <div className="mb-3 flex items-center justify-between px-3">
          <div>
            <p className="text-[12px] font-semibold tracking-wide text-subtle-foreground uppercase">
              {isToday(selected) ? "Today" : format(selected, "EEEE")}
            </p>
            <h2 className="text-[18px] font-semibold tracking-tight">{format(selected, "MMMM d")}</h2>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => newTask({ due_at: selected.toISOString(), all_day: true })}
          >
            <Plus /> Add
          </Button>
        </div>
        {selectedTasks.length ? (
          <div className="space-y-px">
            {selectedTasks.map((t) => (
              <TaskRow
                key={t.id + t.updated_at}
                task={t}
                category={categoryById.get(t.category_id ?? "")}
                compact
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={CalendarDays}
            title="Nothing planned"
            body={`No tasks on ${format(selected, "MMM d")}.`}
            prompt={`What should I plan for ${format(selected, "EEEE, MMM d")}?`}
          />
        )}
      </aside>
    </div>
  );
}

function Chip({ task, color, onOpen }: { task: Task; color: string; onOpen: () => void }) {
  const done = task.status === "done";
  const overdue = isOverdue(task);
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      title={task.all_day ? task.title : `${format(new Date(task.due_at!), "h:mm a")} · ${task.title}`}
      className={cn(
        "flex w-full items-center gap-1.5 truncate rounded-md py-0.5 pr-1.5 pl-1 text-left text-[12px] leading-5 transition-opacity hover:opacity-80",
        done && "opacity-50",
      )}
      style={{ background: `${color}1f` }}
    >
      <span className="h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: color }} />
      {!task.all_day && (
        <span className={cn("hidden shrink-0 tabular-nums text-muted-foreground 2xl:inline", overdue && "text-danger")}>
          {format(new Date(task.due_at!), "h:mm")}
        </span>
      )}
      <span className={cn("truncate text-foreground", done && "line-through")}>{task.title}</span>
    </button>
  );
}
