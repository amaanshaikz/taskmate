// Date formatting helpers that work the same on server (with a timezone) and client.

export function formatDue(iso: string, timeZone?: string, allDay = false): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  }).format(d);
  if (allDay) return date;
  const time = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(d);
  return `${date} · ${time}`;
}

/** e.g. "UTC+05:30" for a timezone at a given instant. */
export function utcOffsetLabel(timeZone: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(at);
  const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name.replace("GMT", "UTC") === "UTC" ? "UTC+00:00" : name.replace("GMT", "UTC");
}

export function nowLabel(timeZone: string, at = new Date()): string {
  const s = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(at);
  return `${s} (${timeZone}, ${utcOffsetLabel(timeZone, at)})`;
}

export function isValidTimeZone(tz: string | undefined | null): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
