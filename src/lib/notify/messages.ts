// Text for notifications. Plain functions so they're easy to test.

type DigestTask = { title: string; due_at: string; all_day: boolean };

/** "2026-12-10" for an instant in a timezone. */
export function localDate(iso: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );
}

export function localTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/** Reminder for one task: "Due at 9:00 AM" / "Due in 5 min" / "Due now". */
export function reminderBody(dueAt: string, timeZone: string, now = new Date()) {
  const mins = Math.round((new Date(dueAt).getTime() - now.getTime()) / 60000);
  if (mins <= 0) return `Due now (${localTime(dueAt, timeZone)})`;
  if (mins < 60) return `Due in ${mins} min, at ${localTime(dueAt, timeZone)}`;
  return `Due at ${localTime(dueAt, timeZone)}`;
}

/** Morning summary, or null when there's nothing to say. */
export function digestMessage(tasks: DigestTask[], today: string, timeZone: string) {
  const todays = tasks
    .filter((t) => localDate(t.due_at, timeZone) === today)
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.due_at.localeCompare(b.due_at));
  const overdue = tasks.filter((t) => localDate(t.due_at, timeZone) < today).length;
  if (!todays.length && !overdue) return null;

  const shown = todays.slice(0, 3).map((t) => (t.all_day ? t.title : `${localTime(t.due_at, timeZone)}  ${t.title}`));
  const extra = [
    todays.length > 3 ? `+${todays.length - 3} more` : "",
    overdue ? `${overdue} overdue` : "",
  ].filter(Boolean);
  if (extra.length) shown.push(extra.join(" · "));

  const title = todays.length
    ? `Today: ${todays.length} task${todays.length === 1 ? "" : "s"}`
    : "Nothing due today";
  return { title, body: shown.join("\n") };
}
