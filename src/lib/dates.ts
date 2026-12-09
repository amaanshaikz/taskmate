// Client-side date grouping (uses the browser's timezone).
import {
  addDays,
  differenceInCalendarDays,
  format,
  isSameDay,
  startOfDay,
} from "date-fns";
import type { Task } from "@/lib/types";

export type Bucket = "overdue" | "today" | "tomorrow" | "week" | "later" | "nodate";

export const BUCKET_LABELS: Record<Bucket, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "Next 7 days",
  later: "Later",
  nodate: "No date",
};

export function bucketOf(task: Task, now = new Date()): Bucket {
  if (!task.due_at) return "nodate";
  const days = differenceInCalendarDays(new Date(task.due_at), now);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days <= 7) return "week";
  return "later";
}

export function isOverdue(task: Task, now = new Date()) {
  if (!task.due_at || task.status === "done") return false;
  const due = new Date(task.due_at);
  if (task.all_day) return startOfDay(due) < startOfDay(now);
  return due < now;
}

/** Short due label for list rows: "9:30 AM", "Tomorrow", "Fri 5:00 PM", "Dec 20". */
export function dueLabel(task: Task, now = new Date()): string | null {
  if (!task.due_at) return null;
  const due = new Date(task.due_at);
  const days = differenceInCalendarDays(due, now);
  const time = task.all_day ? "" : format(due, "h:mm a");
  if (days === 0) return task.all_day ? "Today" : time;
  if (days === 1) return task.all_day ? "Tomorrow" : `Tomorrow ${time}`;
  if (days === -1) return task.all_day ? "Yesterday" : `Yesterday ${time}`;
  if (days > 1 && days < 7) return task.all_day ? format(due, "EEEE") : `${format(due, "EEE")} ${time}`;
  const sameYear = due.getFullYear() === now.getFullYear();
  const date = format(due, sameYear ? "MMM d" : "MMM d, yyyy");
  return task.all_day ? date : `${date}, ${time}`;
}

export function sortTasks(a: Task, b: Task) {
  const ad = a.due_at ? new Date(a.due_at).getTime() : Infinity;
  const bd = b.due_at ? new Date(b.due_at).getTime() : Infinity;
  if (ad !== bd) return ad - bd;
  const rank = { high: 0, medium: 1, low: 2, none: 3 } as const;
  if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
  return a.created_at.localeCompare(b.created_at);
}

export function tasksOnDay(tasks: Task[], day: Date) {
  return tasks.filter((t) => t.due_at && isSameDay(new Date(t.due_at), day)).sort(sortTasks);
}

/** "2026-12-09" and "17:00" from an ISO string, in the browser's timezone. */
export function splitLocal(iso: string | null) {
  if (!iso) return { date: "", time: "" };
  const d = new Date(iso);
  return { date: format(d, "yyyy-MM-dd"), time: format(d, "HH:mm") };
}

/** Local date + optional time → ISO string. */
export function joinLocal(date: string, time: string): string | null {
  if (!date) return null;
  const d = new Date(`${date}T${time || "00:00"}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function todayISO() {
  return startOfDay(new Date()).toISOString();
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export { addDays, format, isSameDay, startOfDay };
