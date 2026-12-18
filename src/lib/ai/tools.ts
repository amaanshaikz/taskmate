import "server-only";
import { z } from "zod";
import type { Supabase } from "@/lib/supabase/server";
import {
  createCategory,
  createTask,
  deleteTask,
  findCategoryByName,
  getCategories,
  getTask,
  setTaskDone,
  updateTask,
  type TaskFields,
} from "@/lib/data";
import { formatDue } from "@/lib/format";
import {
  CATEGORY_COLORS,
  PRIORITIES,
  REPEATS,
  repeatLabel,
  STATUSES,
  type ActionPreview,
  type PreviewLine,
  type Task,
} from "@/lib/types";
import type { ToolSpec } from "./types";
import { listBoards, loadBoardOutline } from "./boards";
import { DRAW_KINDS, drawOnBoard, previewDrawing, type DrawInput } from "./draw";
import { BOARD_COLOR_KEYS } from "@/lib/board";
import { logDrawing } from "@/lib/board-store";

// The actions the AI can take. Defined once; every provider gets the same list.
// Read tools run right away. Write tools become approval cards first.

const isoDate = z
  .string()
  .describe(
    "ISO 8601 date-time with the user's UTC offset, e.g. 2026-12-12T17:00:00+05:30. For all-day tasks use 00:00 local time on that date.",
  );

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

const repeatDays = z
  .array(z.enum(DAY_NAMES))
  .min(1)
  .max(7)
  .optional()
  .describe(
    "With repeat 'custom': the weekdays it repeats on, e.g. ['mon','wed','fri'] for 'every Monday, Wednesday and Friday'. Make ONE task for this, not one per day.",
  );

/** Turns the AI's repeat + day names into the stored fields. Days alone mean a custom repeat. */
function repeatRule(
  repeat: (typeof REPEATS)[number] | undefined,
  days: (typeof DAY_NAMES)[number][] | undefined,
): Pick<TaskFields, "repeat" | "repeat_days"> | null {
  if (days?.length && (!repeat || repeat === "custom")) {
    return { repeat: "custom", repeat_days: [...new Set(days.map((d) => DAY_NAMES.indexOf(d)))] };
  }
  if (repeat === "custom") return { repeat: "weekly" }; // custom with no days falls back to weekly
  return repeat ? { repeat } : null;
}

const schemas = {
  list_tasks: z.object({
    status: z
      .enum(["open", "done", "all"])
      .optional()
      .describe("open (default) = not done yet; done = completed; all = both"),
    from: isoDate.optional().describe("Only tasks due at or after this time"),
    to: isoDate.optional().describe("Only tasks due before this time"),
    search: z.string().optional().describe("Text to match in the title or notes"),
    category: z.string().optional().describe("Category name to filter by"),
  }),
  list_categories: z.object({}),
  list_boards: z.object({}),
  read_board: z.object({
    board: z.string().min(1).max(200).describe("The board's id, or its title (or part of it)"),
  }),
  create_task: z.object({
    title: z.string().min(1).max(300).describe("Short, clear task title"),
    notes: z.string().max(5000).optional().describe("Extra details the user gave"),
    due_at: isoDate.optional(),
    all_day: z.boolean().optional().describe("True when the user gave a date but no time"),
    priority: z.enum(PRIORITIES).optional(),
    category: z
      .string()
      .optional()
      .describe("Category name. Use an existing one when it fits; a new name creates a category."),
    subtasks: z.array(z.string().min(1).max(300)).max(30).optional(),
    repeat: z.enum(REPEATS).optional(),
    repeat_days: repeatDays,
  }),
  update_task: z.object({
    task_id: z.string().describe("Task id from list_tasks"),
    title: z.string().min(1).max(300).optional(),
    notes: z.string().max(5000).optional().describe("Replaces the existing notes"),
    due_at: isoDate.optional(),
    all_day: z.boolean().optional(),
    priority: z.enum(PRIORITIES).optional(),
    status: z.enum(STATUSES).optional(),
    category: z.string().optional().describe("Move to this category (by name)"),
    repeat: z.enum(REPEATS).optional(),
    repeat_days: repeatDays,
    clear: z
      .array(z.enum(["due_at", "notes", "category"]))
      .optional()
      .describe("Fields to remove"),
    add_subtasks: z.array(z.string().min(1).max(300)).max(30).optional(),
  }),
  complete_task: z.object({
    task_id: z.string(),
    done: z.boolean().optional().describe("false to reopen a completed task. Default true."),
  }),
  delete_task: z.object({ task_id: z.string() }),
  draw_on_board: z.object({
    board: z
      .string()
      .max(200)
      .optional()
      .describe("Board to draw on: its id (from the <board> context or list_boards) or its title. Leave out to make a new board."),
    new_board_title: z.string().min(1).max(80).optional().describe("Title for a new board, when board is left out"),
    title: z.string().min(1).max(80).describe("Name of the frame the drawing goes in, e.g. 'Signup flow' or 'Launch ideas'"),
    direction: z
      .enum(["right", "down"])
      .optional()
      .describe("right (default): processes, timelines, pipelines. down: trees, hierarchies, long decision flows."),
    items: z
      .array(
        z.object({
          key: z.string().min(1).max(40).describe("A short id you choose (a, b, c…), used by links"),
          kind: z
            .enum(DRAW_KINDS)
            .optional()
            .describe(
              "note (default) = sticky note for ideas; box = a step; rounded = start/end; decision = a yes/no question (diamond); circle = a milestone; text = a heading or label; task = a card showing an existing task",
            ),
          text: z.string().max(200).optional().describe("2–8 words is best. Not used for task cards."),
          color: z.enum(BOARD_COLOR_KEYS).optional().describe("Only when it means something (e.g. red for risks)"),
          task_id: z.string().optional().describe("Task cards only: the task's id from list_tasks"),
        }),
      )
      .min(1)
      .max(60),
    links: z
      .array(
        z.object({
          from: z.string().describe("key of the item the arrow starts at"),
          to: z.string().describe("key of the item it points to"),
          label: z.string().max(40).optional().describe("e.g. Yes / No after a decision"),
          dashed: z.boolean().optional().describe("For optional or 'maybe' paths"),
        }),
      )
      .max(120)
      .optional(),
  }),
  create_category: z.object({
    name: z.string().min(1).max(40),
    color: z.enum(Object.keys(CATEGORY_COLORS) as [string, ...string[]]).optional(),
  }),
};

type ToolName = keyof typeof schemas;

const descriptions: Record<ToolName, string> = {
  list_tasks:
    "Look up the user's tasks with their ids. Use before changing an existing task, or to answer questions about plans and deadlines.",
  list_categories: "List the user's categories.",
  list_boards: "List the user's Plan boards (whiteboards) with their ids and titles.",
  read_board:
    "Read one of the user's Plan boards as an outline: frames, sticky notes, boxes, decisions, text, task cards, and the arrows between them.",
  create_task: "Create a new task. The user sees an approval card before it is saved.",
  update_task:
    "Change an existing task (title, notes, due date, priority, status, category, repeat, subtasks). The user approves first.",
  complete_task: "Mark a task done (or reopen it). The user approves first.",
  delete_task: "Delete a task and its subtasks. The user approves first. Prefer complete_task for finished work.",
  create_category: "Create a new category. The user approves first.",
  draw_on_board:
    "Draw on one of the user's Plan boards (or a new one): sticky notes, steps, decisions and task cards, joined by arrows. You give the content and the arrows; the app lays it out neatly in a new frame beside what's already there, and never moves or changes existing items. The user sees a preview and approves first.",
};

export const READ_TOOLS = new Set<string>(["list_tasks", "list_categories", "list_boards", "read_board"]);

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(schema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

export const TOOL_SPECS: ToolSpec[] = (Object.keys(schemas) as ToolName[]).map((name) => ({
  name,
  description: descriptions[name],
  parameters: jsonSchema(schemas[name]),
}));

export function isKnownTool(name: string): name is ToolName {
  return name in schemas;
}

export function validateInput(name: string, input: unknown) {
  if (!isKnownTool(name)) return { ok: false as const, error: `Unknown tool ${name}` };
  const parsed = schemas[name].safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: z.prettifyError(parsed.error) };
  }
  return { ok: true as const, data: parsed.data as Record<string, unknown> };
}

// ─── Read tools ─────────────────────────────────

export async function runReadTool(
  sb: Supabase,
  name: string,
  input: Record<string, unknown>,
  tz: string,
): Promise<string> {
  if (name === "list_boards") {
    const boards = await listBoards(sb);
    return JSON.stringify({
      boards: boards.map((b) => ({ id: b.id, title: b.title, items: b.items, edited: formatDue(b.updated_at, tz) })),
    });
  }
  if (name === "read_board") {
    const ref = (input as z.infer<typeof schemas.read_board>).board;
    const board = await loadBoardOutline(sb, ref, tz);
    if (!board) return JSON.stringify({ error: `No board matching "${ref}". Use list_boards to see them.` });
    return board.text;
  }
  if (name === "list_categories") {
    const cats = await getCategories(sb);
    return JSON.stringify(cats.map((c) => ({ id: c.id, name: c.name, color: c.color })));
  }

  const args = input as z.infer<typeof schemas.list_tasks>;
  const cats = await getCategories(sb);
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  // Filters apply to top-level tasks only; subtasks usually have no due date.
  let q = sb.from("tasks").select("*").is("parent_id", null);
  const status = args.status ?? "open";
  if (status === "open") q = q.neq("status", "done");
  if (status === "done") q = q.eq("status", "done");
  if (args.from) q = q.gte("due_at", args.from);
  if (args.to) q = q.lt("due_at", args.to);
  if (args.search) {
    const term = args.search.replace(/[%,()]/g, " ");
    q = q.or(`title.ilike.%${term}%,notes.ilike.%${term}%`);
  }
  if (args.category) {
    const cat = cats.find((c) => c.name.toLowerCase() === args.category!.toLowerCase());
    if (!cat) return JSON.stringify({ tasks: [], note: `No category named ${args.category}` });
    q = q.eq("category_id", cat.id);
  }
  const { data, error } = await q.order("due_at", { ascending: true, nullsFirst: false }).limit(100);
  if (error) throw new Error(error.message);

  const parents = (data ?? []) as Task[];
  const subsByParent = new Map<string, Task[]>();
  if (parents.length) {
    const { data: subs, error: subError } = await sb
      .from("tasks")
      .select("*")
      .in("parent_id", parents.map((t) => t.id))
      .order("position");
    if (subError) throw new Error(subError.message);
    for (const s of (subs ?? []) as Task[]) {
      subsByParent.set(s.parent_id!, [...(subsByParent.get(s.parent_id!) ?? []), s]);
    }
  }

  return JSON.stringify({
    count: parents.length,
    tasks: parents.map((t) => ({
      id: t.id,
      title: t.title,
      due: t.due_at ? formatDue(t.due_at, tz, t.all_day) : null,
      due_at: t.due_at,
      all_day: t.all_day,
      status: t.status,
      priority: t.priority,
      category: t.category_id ? catName.get(t.category_id) ?? null : null,
      repeat: t.repeat === "none" ? null : repeatLabel(t.repeat, t.repeat_days ?? []),
      notes: t.notes ? t.notes.slice(0, 300) : null,
      subtasks: (subsByParent.get(t.id) ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        done: s.status === "done",
      })),
    })),
  });
}

// ─── Write tools: preview (approval card) ───────

const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace("_", " ");

async function categoryLine(sb: Supabase, name: string | undefined): Promise<string | null> {
  if (!name) return null;
  const existing = await findCategoryByName(sb, name);
  return existing ? existing.name : `${name.trim()} (new)`;
}

export async function buildPreview(
  sb: Supabase,
  name: string,
  input: Record<string, unknown>,
  tz: string,
): Promise<ActionPreview> {
  switch (name) {
    case "create_task": {
      const a = input as z.infer<typeof schemas.create_task>;
      const lines: PreviewLine[] = [];
      if (a.due_at) lines.push({ label: "Due", to: formatDue(a.due_at, tz, a.all_day) });
      const cat = await categoryLine(sb, a.category);
      if (cat) lines.push({ label: "Category", to: cat });
      if (a.priority && a.priority !== "none") lines.push({ label: "Priority", to: label(a.priority) });
      const rule = repeatRule(a.repeat, a.repeat_days);
      if (rule && rule.repeat !== "none") lines.push({ label: "Repeats", to: repeatLabel(rule.repeat!, rule.repeat_days) });
      if (a.notes) lines.push({ label: "Notes", to: a.notes.length > 160 ? a.notes.slice(0, 160) + "…" : a.notes });
      if (a.subtasks?.length) lines.push({ label: "Subtasks", to: a.subtasks.join(" · ") });
      return { verb: "Create task", title: a.title, lines };
    }
    case "update_task": {
      const a = input as z.infer<typeof schemas.update_task>;
      const task = await getTask(sb, a.task_id);
      if (!task) throw new Error("No task with that id. Call list_tasks to find the right one.");
      const cats = await getCategories(sb);
      const catName = (id: string | null) => cats.find((c) => c.id === id)?.name ?? "None";
      const lines: PreviewLine[] = [];
      const clear = new Set(a.clear ?? []);
      if (a.title && a.title !== task.title) lines.push({ label: "Title", from: task.title, to: a.title });
      if (a.due_at || clear.has("due_at")) {
        lines.push({
          label: "Due",
          from: task.due_at ? formatDue(task.due_at, tz, task.all_day) : "None",
          to: a.due_at ? formatDue(a.due_at, tz, a.all_day ?? task.all_day) : "None",
        });
      }
      if (a.priority && a.priority !== task.priority) {
        lines.push({ label: "Priority", from: label(task.priority), to: label(a.priority) });
      }
      if (a.status && a.status !== task.status) {
        lines.push({ label: "Status", from: label(task.status), to: label(a.status) });
      }
      if (a.category || clear.has("category")) {
        lines.push({
          label: "Category",
          from: catName(task.category_id),
          to: a.category ? (await categoryLine(sb, a.category)) ?? "None" : "None",
        });
      }
      const rule = repeatRule(a.repeat, a.repeat_days);
      if (rule) {
        const from = repeatLabel(task.repeat, task.repeat_days ?? []);
        const to = repeatLabel(rule.repeat!, rule.repeat_days);
        if (from !== to) lines.push({ label: "Repeats", from, to });
      }
      if (a.notes !== undefined || clear.has("notes")) {
        lines.push({ label: "Notes", to: a.notes ? (a.notes.length > 160 ? a.notes.slice(0, 160) + "…" : a.notes) : "Removed" });
      }
      if (a.add_subtasks?.length) lines.push({ label: "Add subtasks", to: a.add_subtasks.join(" · ") });
      return { verb: "Edit task", title: task.title, lines };
    }
    case "complete_task": {
      const a = input as z.infer<typeof schemas.complete_task>;
      const task = await getTask(sb, a.task_id);
      if (!task) throw new Error("No task with that id. Call list_tasks to find the right one.");
      const done = a.done ?? true;
      const lines: PreviewLine[] = [];
      if (done && task.repeat !== "none" && task.due_at) {
        lines.push({ label: "Repeats", to: `${repeatLabel(task.repeat, task.repeat_days ?? [])} — moves to the next date` });
      }
      return { verb: done ? "Complete task" : "Reopen task", title: task.title, lines };
    }
    case "delete_task": {
      const a = input as z.infer<typeof schemas.delete_task>;
      const task = await getTask(sb, a.task_id);
      if (!task) throw new Error("No task with that id. Call list_tasks to find the right one.");
      const { count } = await sb
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .eq("parent_id", task.id);
      const lines: PreviewLine[] = [];
      if (task.due_at) lines.push({ label: "Due", to: formatDue(task.due_at, tz, task.all_day) });
      if (count) lines.push({ label: "Subtasks", to: `${count} will also be deleted` });
      return { verb: "Delete task", title: task.title, lines, danger: true };
    }
    case "draw_on_board":
      return previewDrawing(sb, input as DrawInput);
    case "create_category": {
      const a = input as z.infer<typeof schemas.create_category>;
      return {
        verb: "Create category",
        title: a.name,
        lines: a.color ? [{ label: "Color", to: label(a.color) }] : [],
      };
    }
  }
  throw new Error(`Unknown tool ${name}`);
}

// ─── Write tools: run after approval ────────────

async function resolveCategory(sb: Supabase, name: string): Promise<string> {
  const existing = await findCategoryByName(sb, name);
  if (existing) return existing.id;
  const created = await createCategory(sb, { name }, "ai");
  return created.data.id;
}

export type WriteOutcome = {
  ok: boolean;
  message: string;
  task_id?: string;
  board_id?: string;
  activityId?: string;
};

export async function runWriteTool(
  sb: Supabase,
  name: string,
  input: Record<string, unknown>,
  tz: string,
): Promise<WriteOutcome> {
  switch (name) {
    case "create_task": {
      const a = input as z.infer<typeof schemas.create_task>;
      const fields: TaskFields & { title: string } = {
        title: a.title,
        notes: a.notes ?? null,
        due_at: a.due_at ?? null,
        all_day: a.all_day ?? false,
        priority: a.priority ?? "none",
        ...(repeatRule(a.repeat, a.repeat_days) ?? { repeat: "none" }),
        category_id: a.category ? await resolveCategory(sb, a.category) : null,
      };
      const { data, activityId } = await createTask(sb, fields, "ai", a.subtasks ?? []);
      return { ok: true, message: `Created "${data.title}" (id ${data.id}).`, task_id: data.id, activityId };
    }
    case "update_task": {
      const a = input as z.infer<typeof schemas.update_task>;
      const clear = new Set(a.clear ?? []);
      const patch: TaskFields = {};
      if (a.title) patch.title = a.title;
      if (a.notes !== undefined) patch.notes = a.notes;
      if (a.due_at) patch.due_at = a.due_at;
      if (a.all_day !== undefined) patch.all_day = a.all_day;
      if (a.priority) patch.priority = a.priority;
      if (a.status) patch.status = a.status;
      Object.assign(patch, repeatRule(a.repeat, a.repeat_days));
      if (a.category) patch.category_id = await resolveCategory(sb, a.category);
      if (clear.has("due_at")) patch.due_at = null;
      if (clear.has("notes")) patch.notes = null;
      if (clear.has("category")) patch.category_id = null;
      const { data, activityId } = await updateTask(sb, a.task_id, patch, "ai", a.add_subtasks ?? []);
      return { ok: true, message: `Updated "${data.title}".`, task_id: data.id, activityId };
    }
    case "complete_task": {
      const a = input as z.infer<typeof schemas.complete_task>;
      const done = a.done ?? true;
      const { data, activityId, rolledTo } = await setTaskDone(sb, a.task_id, done, "ai");
      const message = rolledTo
        ? `Completed this occurrence of "${data.title}"; next one is ${formatDue(rolledTo, tz, data.all_day)}.`
        : `${done ? "Completed" : "Reopened"} "${data.title}".`;
      return { ok: true, message, task_id: data.id, activityId };
    }
    case "delete_task": {
      const a = input as z.infer<typeof schemas.delete_task>;
      const { data, activityId } = await deleteTask(sb, a.task_id, "ai");
      return { ok: true, message: `Deleted "${data.title}".`, activityId };
    }
    case "draw_on_board": {
      const out = await drawOnBoard(sb, input as DrawInput);
      const activityId = await logDrawing(sb, out.record);
      return {
        ok: true,
        message: `Drew "${out.frameTitle}" on the board "${out.boardTitle}" (board id ${out.boardId}).`,
        board_id: out.boardId,
        activityId,
      };
    }
    case "create_category": {
      const a = input as z.infer<typeof schemas.create_category>;
      const { data, activityId } = await createCategory(sb, { name: a.name, color: a.color }, "ai");
      return { ok: true, message: `Created category "${data.name}".`, activityId };
    }
  }
  throw new Error(`Unknown tool ${name}`);
}
