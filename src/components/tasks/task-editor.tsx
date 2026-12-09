"use client";

import { createContext, useCallback, useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { Check, Flag, Loader2, Plus, Repeat as RepeatIcon, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { joinLocal, splitLocal } from "@/lib/dates";
import {
  categoryHex,
  PRIORITIES,
  REPEATS,
  repeatLabel,
  WEEKDAYS,
  type Category,
  type Priority,
  type Repeat,
  type Task,
} from "@/lib/types";
import {
  createTaskAction,
  deleteTaskAction,
  setTaskDoneAction,
  updateTaskAction,
} from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/field";

type Defaults = Partial<Pick<Task, "due_at" | "all_day" | "category_id" | "priority">>;

type EditorApi = {
  openTask: (task: Task) => void;
  openTaskById: (id: string) => void;
  newTask: (defaults?: Defaults) => void;
};

const EditorContext = createContext<EditorApi | null>(null);

export function useTaskEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useTaskEditor must be used inside TaskEditorProvider");
  return ctx;
}

export const PRIORITY_STYLE: Record<Priority, { label: string; color: string }> = {
  none: { label: "None", color: "var(--subtle-foreground)" },
  low: { label: "Low", color: "#3b82f6" },
  medium: { label: "Medium", color: "#f59e0b" },
  high: { label: "High", color: "#ef4444" },
};

/** Monday-first order for the day picker. */
const PICKER_DAYS = [1, 2, 3, 4, 5, 6, 0];

type State = { mode: "closed" } | { mode: "new"; defaults: Defaults } | { mode: "edit"; task: Task };

export function TaskEditorProvider({
  categories,
  children,
}: {
  categories: Category[];
  children: React.ReactNode;
}) {
  const [state, setState] = useState<State>({ mode: "closed" });

  const api: EditorApi = {
    openTask: useCallback((task: Task) => setState({ mode: "edit", task }), []),
    newTask: useCallback((defaults: Defaults = {}) => setState({ mode: "new", defaults }), []),
    openTaskById: useCallback(async (id: string) => {
      const { data } = await createClient().from("tasks").select("*").eq("id", id).maybeSingle();
      if (data) setState({ mode: "edit", task: data as Task });
    }, []),
  };

  const open = state.mode !== "closed";
  const key = state.mode === "edit" ? state.task.id + state.task.updated_at : state.mode;

  return (
    <EditorContext.Provider value={api}>
      {children}
      <Dialog.Root open={open} onOpenChange={(o) => !o && setState({ mode: "closed" })}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
          <Dialog.Content
            aria-describedby={undefined}
            className={cn(
              "fixed z-50 flex flex-col bg-card shadow-2xl outline-none",
              // phone: bottom sheet
              "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-3xl",
              // desktop: right panel
              "md:inset-y-3 md:right-3 md:left-auto md:max-h-none md:w-[460px] md:rounded-2xl md:border md:border-border",
            )}
          >
            {open && (
              <EditorBody
                key={key}
                state={state}
                categories={categories}
                onClose={() => setState({ mode: "closed" })}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </EditorContext.Provider>
  );
}

function EditorBody({
  state,
  categories,
  onClose,
}: {
  state: Exclude<State, { mode: "closed" }>;
  categories: Category[];
  onClose: () => void;
}) {
  const router = useRouter();
  const task = state.mode === "edit" ? state.task : null;
  const initial: Defaults = state.mode === "edit" ? state.task : state.defaults;
  const split = splitLocal(initial.due_at ?? null);

  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [date, setDate] = useState(split.date);
  const [time, setTime] = useState(initial.all_day ? "" : split.time);
  const [priority, setPriority] = useState<Priority>(initial.priority ?? "none");
  const [categoryId, setCategoryId] = useState<string | null>(initial.category_id ?? null);
  const [repeat, setRepeat] = useState<Repeat>(task?.repeat ?? "none");
  const [repeatDays, setRepeatDays] = useState<number[]>(task?.repeat_days ?? []);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  function save() {
    if (!title.trim()) {
      setError("Give the task a title");
      return;
    }
    const finalRepeat: Repeat = !date ? "none" : repeat === "custom" && repeatDays.length === 0 ? "weekly" : repeat;
    const fields = {
      title: title.trim(),
      notes: notes.trim() || null,
      due_at: joinLocal(date, time),
      all_day: Boolean(date) && !time,
      priority,
      category_id: categoryId,
      repeat: finalRepeat,
      // Only sent for custom repeats; other rules ignore the days.
      ...(finalRepeat === "custom" ? { repeat_days: repeatDays } : {}),
    };
    startTransition(async () => {
      const res = task ? await updateTaskAction(task.id, fields) : await createTaskAction(fields);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onClose();
      router.refresh();
    });
  }

  function remove() {
    if (!task) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    startTransition(async () => {
      const res = await deleteTaskAction(task.id);
      if (!res.ok) return setError(res.error);
      onClose();
      router.refresh();
    });
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
      }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 px-5 pt-4 pb-2">
        <div className="mx-auto h-1 w-10 rounded-full bg-border md:hidden" />
      </div>
      <div className="flex items-center justify-between px-5 pb-1">
        <Dialog.Title className="text-[13px] font-medium text-muted-foreground">
          {task ? (task.source === "ai" ? "Task · added by assistant" : "Task") : "New task"}
        </Dialog.Title>
        <Dialog.Close asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Close">
            <X />
          </Button>
        </Dialog.Close>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-5">
        <textarea
          autoFocus={!task}
          rows={1}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) e.preventDefault();
          }}
          placeholder="What needs doing?"
          className="field-sizing-content w-full resize-none bg-transparent text-xl leading-snug font-semibold tracking-tight placeholder:text-subtle-foreground focus:outline-none"
        />

        <div>
          <Label htmlFor="notes">Notes</Label>
          <Textarea
            id="notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Details, links, context…"
            className="field-sizing-content min-h-20"
          />
        </div>

        <div>
          <Label>Due</Label>
          <div className="flex gap-2">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1" aria-label="Due date" />
            <Input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              disabled={!date}
              className="w-[8.5rem]"
              aria-label="Due time"
            />
            {(date || time) && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Clear due date"
                onClick={() => {
                  setDate("");
                  setTime("");
                }}
              >
                <X />
              </Button>
            )}
          </div>
          {date && !time && <p className="mt-1.5 text-[12px] text-subtle-foreground">All day. Add a time to make it timed.</p>}
        </div>

        <div>
          <Label>Priority</Label>
          <div className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-muted/50 p-1">
            {PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriority(p)}
                className={cn(
                  "flex h-9 items-center justify-center gap-1.5 rounded-lg text-[13px] text-muted-foreground transition-colors",
                  priority === p && "bg-card font-medium text-foreground shadow-sm",
                )}
              >
                <Flag className="size-3.5" style={{ color: PRIORITY_STYLE[p].color }} />
                {PRIORITY_STYLE[p].label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <Label>Category</Label>
          <div className="flex flex-wrap gap-1.5">
            <Chip active={!categoryId} onClick={() => setCategoryId(null)}>
              None
            </Chip>
            {categories.map((c) => (
              <Chip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
                <span className="size-2 rounded-full" style={{ background: categoryHex(c.color) }} />
                {c.name}
              </Chip>
            ))}
          </div>
        </div>

        {date && (
          <div>
            <Label htmlFor="repeat">Repeat</Label>
            <div className="relative">
              <RepeatIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle-foreground" />
              <Select
                id="repeat"
                value={repeat}
                onChange={(e) => {
                  const next = e.target.value as Repeat;
                  setRepeat(next);
                  // Start a custom rule from the due date's own weekday.
                  if (next === "custom" && repeatDays.length === 0) {
                    setRepeatDays([new Date(`${date}T00:00`).getDay()]);
                  }
                }}
                className="pl-10"
              >
                {REPEATS.map((r) => (
                  <option key={r} value={r}>
                    {r === "custom" ? "On certain days" : repeatLabel(r)}
                  </option>
                ))}
              </Select>
            </div>
            {repeat === "custom" && (
              <div className="mt-2 grid grid-cols-7 gap-1" role="group" aria-label="Repeat on">
                {PICKER_DAYS.map((d) => {
                  const on = repeatDays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setRepeatDays(on ? repeatDays.filter((x) => x !== d) : [...repeatDays, d])}
                      className={cn(
                        "h-9 rounded-lg border text-[13px] transition-colors",
                        on
                          ? "border-accent bg-accent-soft font-medium text-accent-soft-foreground"
                          : "border-border bg-muted/50 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {WEEKDAYS[d]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {task ? (
          <Subtasks parent={task} />
        ) : (
          <p className="text-[13px] text-subtle-foreground">You can add subtasks after saving.</p>
        )}

        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      </div>

      {/* Footer */}
      <div className="pb-safe flex items-center gap-2 border-t border-border px-5 py-3">
        {task && (
          <Button variant={confirmDelete ? "danger" : "danger-ghost"} size="md" onClick={remove} disabled={pending}>
            <Trash2 />
            {confirmDelete ? "Confirm delete" : "Delete"}
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Dialog.Close asChild>
            <Button variant="outline">Cancel</Button>
          </Dialog.Close>
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Check />}
            {task ? "Save" : "Add task"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] text-muted-foreground transition-colors hover:bg-muted",
        active && "border-accent bg-accent-soft text-accent-soft-foreground hover:bg-accent-soft",
      )}
    >
      {children}
    </button>
  );
}

function Subtasks({ parent }: { parent: Task }) {
  const router = useRouter();
  const [items, setItems] = useState<Task[] | null>(null);
  const [draft, setDraft] = useState("");
  const [, startTransition] = useTransition();

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from("tasks")
      .select("*")
      .eq("parent_id", parent.id)
      .order("position")
      .order("created_at");
    setItems((data as Task[]) ?? []);
  }, [parent.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads subtasks when the panel opens
    load();
  }, [load]);

  function add() {
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    startTransition(async () => {
      await createTaskAction({ title, parent_id: parent.id, category_id: parent.category_id });
      await load();
      router.refresh();
    });
  }

  function toggle(t: Task) {
    setItems((prev) => prev?.map((s) => (s.id === t.id ? { ...s, status: s.status === "done" ? "todo" : "done" } : s)) ?? null);
    startTransition(async () => {
      await setTaskDoneAction(t.id, t.status !== "done");
      router.refresh();
    });
  }

  function remove(t: Task) {
    setItems((prev) => prev?.filter((s) => s.id !== t.id) ?? null);
    startTransition(async () => {
      await deleteTaskAction(t.id);
      router.refresh();
    });
  }

  const doneCount = items?.filter((s) => s.status === "done").length ?? 0;

  return (
    <div>
      <Label>
        Subtasks{items && items.length > 0 && <span className="ml-1 text-subtle-foreground">{doneCount}/{items.length}</span>}
      </Label>
      <div className="overflow-hidden rounded-xl border border-border">
        {items?.map((s) => (
          <div key={s.id} className="group flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
            <button
              type="button"
              onClick={() => toggle(s)}
              aria-label={s.status === "done" ? "Mark not done" : "Mark done"}
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-border-strong transition-colors",
                s.status === "done" && "border-accent bg-accent text-accent-foreground",
              )}
            >
              {s.status === "done" && <Check className="size-3.5" strokeWidth={3} />}
            </button>
            <span className={cn("flex-1 text-[14px]", s.status === "done" && "text-subtle-foreground line-through")}>
              {s.title}
            </span>
            <button
              type="button"
              onClick={() => remove(s)}
              aria-label="Delete subtask"
              className="text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger max-md:opacity-100"
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
        <div className="flex items-center gap-3 px-3 py-1.5">
          <Plus className="size-5 shrink-0 text-subtle-foreground" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="Add a subtask"
            className="h-8 flex-1 bg-transparent text-[14px] placeholder:text-subtle-foreground focus:outline-none"
          />
          {draft && (
            <Button size="sm" variant="secondary" onClick={add}>
              Add
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
