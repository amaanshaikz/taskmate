import "server-only";
import { addDays, addMonths, addWeeks } from "date-fns";
import type { Supabase } from "@/lib/supabase/server";
import type { Category, Priority, Repeat, Status, Task } from "@/lib/types";
import { undoBoardEdit, undoDrawing, type DrawingRecord, type EditBoardRecord } from "@/lib/board-store";
import { undoNote, undoPicture, type NoteRecord } from "@/lib/note-store";

// Every change to tasks and categories goes through this file, whether it
// comes from a page (actor "user") or from an approved AI action (actor "ai").
// Each change writes an activity_log row so it can be undone.

export type Actor = "user" | "ai";

export type TaskFields = {
  title?: string;
  notes?: string | null;
  due_at?: string | null;
  all_day?: boolean;
  priority?: Priority;
  status?: Status;
  repeat?: Repeat;
  repeat_days?: number[];
  category_id?: string | null;
  parent_id?: string | null;
};

type Result<T> = { data: T; activityId: string };

async function log(
  sb: Supabase,
  entry: {
    actor: Actor;
    action: string;
    entity: "task" | "category";
    entity_id: string;
    before?: unknown;
    after?: unknown;
  },
): Promise<string> {
  const { data, error } = await sb
    .from("activity_log")
    .insert({ ...entry, before: entry.before ?? null, after: entry.after ?? null })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id;
}

function fail(message: string): never {
  throw new Error(message);
}

// ─── Reads ──────────────────────────────────────

export async function getCategories(sb: Supabase): Promise<Category[]> {
  const { data, error } = await sb
    .from("categories")
    .select("id,name,color,position")
    .order("position")
    .order("created_at");
  if (error) fail(error.message);
  return data ?? [];
}

export async function getTask(sb: Supabase, id: string): Promise<Task | null> {
  const { data } = await sb.from("tasks").select("*").eq("id", id).maybeSingle();
  return (data as Task) ?? null;
}

export async function getTasks(
  sb: Supabase,
  opts: { includeDone?: boolean; from?: string; to?: string } = {},
): Promise<Task[]> {
  let q = sb.from("tasks").select("*");
  if (!opts.includeDone) q = q.neq("status", "done");
  if (opts.from) q = q.gte("due_at", opts.from);
  if (opts.to) q = q.lt("due_at", opts.to);
  const { data, error } = await q
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("position")
    .order("created_at");
  if (error) fail(error.message);
  return (data as Task[]) ?? [];
}

/** Finds a category by name (case-insensitive). */
export async function findCategoryByName(sb: Supabase, name: string) {
  const { data } = await sb.from("categories").select("id,name,color,position").ilike("name", name.trim());
  return (data?.[0] as Category | undefined) ?? null;
}

// ─── Tasks ──────────────────────────────────────

export async function createTask(
  sb: Supabase,
  fields: TaskFields & { title: string },
  actor: Actor,
  subtasks: string[] = [],
): Promise<Result<Task>> {
  const { data, error } = await sb
    .from("tasks")
    .insert({ ...fields, source: actor === "ai" ? "ai" : "manual" })
    .select("*")
    .single();
  if (error) fail(error.message);
  const task = data as Task;

  let children: Task[] = [];
  if (subtasks.length) {
    const { data: subs, error: subErr } = await sb
      .from("tasks")
      .insert(
        subtasks.map((title, i) => ({
          title,
          parent_id: task.id,
          category_id: task.category_id,
          position: i,
          source: actor === "ai" ? "ai" : "manual",
        })),
      )
      .select("*");
    if (subErr) fail(subErr.message);
    children = (subs as Task[]) ?? [];
  }

  const activityId = await log(sb, {
    actor,
    action: "create",
    entity: "task",
    entity_id: task.id,
    after: { task, subtasks: children },
  });
  return { data: task, activityId };
}

export async function updateTask(
  sb: Supabase,
  id: string,
  patch: TaskFields,
  actor: Actor,
  addSubtasks: string[] = [],
): Promise<Result<Task>> {
  const before = await getTask(sb, id);
  if (!before) fail("Task not found");

  const next: TaskFields & { completed_at?: string | null } = { ...patch };
  if (patch.status && patch.status !== before.status) {
    next.completed_at = patch.status === "done" ? new Date().toISOString() : null;
  }

  // Adding only subtasks leaves nothing to update on the task itself.
  let data: Task = before;
  if (Object.keys(next).length) {
    const res = await sb.from("tasks").update(next).eq("id", id).select("*").single();
    if (res.error) fail(res.error.message);
    data = res.data as Task;
  }

  let added: Task[] = [];
  if (addSubtasks.length) {
    // New subtasks go after the existing ones.
    const { count } = await sb.from("tasks").select("id", { count: "exact", head: true }).eq("parent_id", id);
    const { data: subs, error: subErr } = await sb
      .from("tasks")
      .insert(
        addSubtasks.map((title, i) => ({
          title,
          parent_id: id,
          category_id: before.category_id,
          position: (count ?? 0) + i,
          source: actor === "ai" ? "ai" : "manual",
        })),
      )
      .select("*");
    if (subErr) fail(subErr.message);
    added = (subs as Task[]) ?? [];
  }

  const activityId = await log(sb, {
    actor,
    action: "update",
    entity: "task",
    entity_id: id,
    before: { task: before },
    after: { task: data, added_subtasks: added },
  });
  return { data, activityId };
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Weekday number (0 = Sunday) of an instant, as seen in the given timezone. */
function weekdayIn(d: Date, tz: string): number {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(d);
  return WEEKDAY_INDEX[name] ?? d.getUTCDay();
}

/** First day after `d` that falls on one of `days`, judged in the user's timezone. */
function nextOnDays(d: Date, days: number[], tz: string): string {
  let n = addDays(d, 1);
  for (let i = 0; i < 7 && !days.includes(weekdayIn(n, tz)); i++) n = addDays(n, 1);
  return n.toISOString();
}

/** Next due date for a repeating task. */
export function nextOccurrence(
  dueAt: string,
  repeat: Repeat,
  days: number[] = [],
  tz = "UTC",
): string | null {
  const d = new Date(dueAt);
  switch (repeat) {
    case "daily":
      return addDays(d, 1).toISOString();
    case "weekdays":
      return nextOnDays(d, [1, 2, 3, 4, 5], tz);
    case "custom":
      return days.length ? nextOnDays(d, days, tz) : addWeeks(d, 1).toISOString();
    case "weekly":
      return addWeeks(d, 1).toISOString();
    case "monthly":
      return addMonths(d, 1).toISOString();
    default:
      return null;
  }
}

/**
 * Marks a task done (or not done). A repeating task with a due date rolls
 * forward to its next date instead of being closed.
 */
export async function setTaskDone(
  sb: Supabase,
  id: string,
  done: boolean,
  actor: Actor,
): Promise<Result<Task> & { rolledTo?: string }> {
  const before = await getTask(sb, id);
  if (!before) fail("Task not found");

  if (done && before.repeat !== "none" && before.due_at) {
    const { data: prof } = await sb.from("profiles").select("timezone").maybeSingle();
    const tz = prof?.timezone ?? "UTC";
    // Skip dates already in the past, so an overdue repeat lands on its next upcoming date.
    let nextDue = nextOccurrence(before.due_at, before.repeat, before.repeat_days ?? [], tz)!;
    for (let i = 0; i < 400 && new Date(nextDue) <= new Date(); i++) {
      nextDue = nextOccurrence(nextDue, before.repeat, before.repeat_days ?? [], tz)!;
    }
    const { data, error } = await sb
      .from("tasks")
      .update({ due_at: nextDue, status: "todo", completed_at: null })
      .eq("id", id)
      .select("*")
      .single();
    if (error) fail(error.message);
    const activityId = await log(sb, {
      actor,
      action: "complete",
      entity: "task",
      entity_id: id,
      before: { task: before },
      after: { task: data },
    });
    return { data: data as Task, activityId, rolledTo: nextDue };
  }

  const { data, error } = await sb
    .from("tasks")
    .update({
      status: done ? "done" : "todo",
      completed_at: done ? new Date().toISOString() : null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error) fail(error.message);
  const activityId = await log(sb, {
    actor,
    action: done ? "complete" : "reopen",
    entity: "task",
    entity_id: id,
    before: { task: before },
    after: { task: data },
  });
  return { data: data as Task, activityId };
}

export async function deleteTask(sb: Supabase, id: string, actor: Actor): Promise<Result<Task>> {
  const before = await getTask(sb, id);
  if (!before) fail("Task not found");
  const { data: subs } = await sb.from("tasks").select("*").eq("parent_id", id);

  const { error } = await sb.from("tasks").delete().eq("id", id);
  if (error) fail(error.message);

  const activityId = await log(sb, {
    actor,
    action: "delete",
    entity: "task",
    entity_id: id,
    before: { task: before, subtasks: subs ?? [] },
  });
  return { data: before, activityId };
}

// ─── Categories ─────────────────────────────────

export async function createCategory(
  sb: Supabase,
  fields: { name: string; color?: string },
  actor: Actor,
): Promise<Result<Category>> {
  const existing = await getCategories(sb);
  const { data, error } = await sb
    .from("categories")
    .insert({ name: fields.name.trim(), color: fields.color ?? "slate", position: existing.length })
    .select("id,name,color,position")
    .single();
  if (error) fail(error.code === "23505" ? "A category with that name already exists" : error.message);
  const activityId = await log(sb, {
    actor,
    action: "create",
    entity: "category",
    entity_id: data.id,
    after: { category: data },
  });
  return { data: data as Category, activityId };
}

export async function updateCategory(
  sb: Supabase,
  id: string,
  patch: { name?: string; color?: string },
  actor: Actor,
): Promise<Result<Category>> {
  const { data: before } = await sb.from("categories").select("*").eq("id", id).single();
  const { data, error } = await sb
    .from("categories")
    .update(patch)
    .eq("id", id)
    .select("id,name,color,position")
    .single();
  if (error) fail(error.code === "23505" ? "A category with that name already exists" : error.message);
  const activityId = await log(sb, {
    actor,
    action: "update",
    entity: "category",
    entity_id: id,
    before: { category: before },
    after: { category: data },
  });
  return { data: data as Category, activityId };
}

export async function deleteCategory(sb: Supabase, id: string, actor: Actor): Promise<Result<null>> {
  const { data: before } = await sb.from("categories").select("*").eq("id", id).single();
  const { data: taskIds } = await sb.from("tasks").select("id").eq("category_id", id);
  const { error } = await sb.from("categories").delete().eq("id", id);
  if (error) fail(error.message);
  const activityId = await log(sb, {
    actor,
    action: "delete",
    entity: "category",
    entity_id: id,
    before: { category: before, task_ids: (taskIds ?? []).map((t) => t.id) },
  });
  return { data: null, activityId };
}

// ─── Undo ───────────────────────────────────────

const TASK_COLUMNS = [
  "id", "category_id", "parent_id", "title", "notes", "due_at", "all_day",
  "priority", "status", "repeat", "repeat_days", "completed_at", "source", "position",
] as const;

function taskRow(t: Record<string, unknown>) {
  return Object.fromEntries(TASK_COLUMNS.map((k) => [k, t[k]]));
}

export async function undoActivity(sb: Supabase, activityId: string) {
  const { data: entry, error } = await sb
    .from("activity_log")
    .select("*")
    .eq("id", activityId)
    .single();
  if (error || !entry) fail("Nothing to undo");
  if (entry.undone_at) fail("Already undone");

  const before = entry.before as Record<string, unknown> | null;
  const after = entry.after as Record<string, unknown> | null;

  if (entry.entity === "board" && entry.action === "edit") {
    const rec = after as unknown as EditBoardRecord;
    await undoBoardEdit(sb, rec);
    if (rec.picture) await undoPicture(sb, rec.picture);
  } else if (entry.entity === "board") {
    // An AI drawing: take back what it added (and the board, if it made one).
    await undoDrawing(sb, after as unknown as DrawingRecord);
  } else if (entry.entity === "note") {
    await undoNote(sb, entry.entity_id, { before, after } as NoteRecord);
  } else if (entry.entity === "task") {
    switch (entry.action) {
      case "create": {
        const { error: e } = await sb.from("tasks").delete().eq("id", entry.entity_id);
        if (e) fail(e.message);
        break;
      }
      case "update":
      case "complete":
      case "reopen": {
        const prev = taskRow((before?.task ?? {}) as Record<string, unknown>);
        const { error: e } = await sb.from("tasks").update(prev).eq("id", entry.entity_id);
        if (e) fail(e.message);
        const added = (after?.added_subtasks ?? []) as { id: string }[];
        if (added.length) await sb.from("tasks").delete().in("id", added.map((s) => s.id));
        break;
      }
      case "delete": {
        const task = taskRow((before?.task ?? {}) as Record<string, unknown>);
        const subs = ((before?.subtasks ?? []) as Record<string, unknown>[]).map(taskRow);
        const { error: e } = await sb.from("tasks").insert(task);
        if (e) fail(e.message);
        if (subs.length) await sb.from("tasks").insert(subs);
        break;
      }
    }
  } else {
    switch (entry.action) {
      case "create": {
        await sb.from("categories").delete().eq("id", entry.entity_id);
        break;
      }
      case "update": {
        const c = before?.category as Record<string, unknown>;
        await sb.from("categories").update({ name: c.name, color: c.color }).eq("id", entry.entity_id);
        break;
      }
      case "delete": {
        const c = before?.category as Record<string, unknown>;
        const { error: e } = await sb
          .from("categories")
          .insert({ id: c.id, name: c.name, color: c.color, position: c.position });
        if (e) fail(e.message);
        const ids = (before?.task_ids ?? []) as string[];
        if (ids.length) await sb.from("tasks").update({ category_id: c.id }).in("id", ids);
        break;
      }
    }
  }

  await Promise.all([
    sb.from("activity_log").update({ undone_at: new Date().toISOString() }).eq("id", activityId),
    sb.from("actions").update({ status: "undone" }).eq("activity_id", activityId),
  ]);
}
