import type { DiffLine } from "@/lib/note";

// Database row shapes shared by server and client code.

export const PRIORITIES = ["none", "low", "medium", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = ["todo", "in_progress", "done"] as const;
export type Status = (typeof STATUSES)[number];

export const REPEATS = ["none", "daily", "weekdays", "weekly", "monthly", "custom"] as const;
export type Repeat = (typeof REPEATS)[number];

/** Weekday short names, indexed 0 = Sunday ... 6 = Saturday (same as repeat_days). */
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Human label for a repeat rule, e.g. "Every week" or "Every Mon, Wed, Fri". */
export function repeatLabel(repeat: Repeat, days: number[] = []): string {
  switch (repeat) {
    case "daily":
      return "Every day";
    case "weekdays":
      return "Every weekday";
    case "weekly":
      return "Every week";
    case "monthly":
      return "Every month";
    case "custom": {
      // Monday-first order reads naturally: Mon, Wed, Fri ... Sun.
      const sorted = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      return sorted.length ? `Every ${sorted.map((d) => WEEKDAYS[d]).join(", ")}` : "Every week";
    }
    default:
      return "Doesn't repeat";
  }
}

export type Category = {
  id: string;
  name: string;
  color: string;
  position: number;
};

export type Task = {
  id: string;
  category_id: string | null;
  parent_id: string | null;
  title: string;
  notes: string | null;
  due_at: string | null;
  all_day: boolean;
  priority: Priority;
  status: Status;
  repeat: Repeat;
  /** Weekdays for a "custom" repeat: 0 = Sunday ... 6 = Saturday. */
  repeat_days: number[];
  completed_at: string | null;
  source: "manual" | "ai";
  position: number;
  created_at: string;
  updated_at: string;
};

export type Conversation = {
  id: string;
  title: string;
  model: string;
  updated_at: string;
};

export type Profile = {
  id: string;
  timezone: string;
  default_model: string;
  auto_approve: boolean;
  digest_enabled?: boolean;
  /** "08:00:00" */
  digest_time?: string;
  /** Minutes before a task to remind; null = off. */
  remind_before_min?: number | null;
};

/** A line in an approval card: "Due: Fri 5pm" or "Due: Thu → Fri". */
export type PreviewLine = { label: string; from?: string | null; to?: string | null };
/** A small picture of what the AI will draw on a board: boxes [x, y, w, h, kind, color] and arrow lines. */
export type DrawingPreview = {
  w: number;
  h: number;
  boxes: [number, number, number, number, string, string | null][];
  lines: [number, number, number, number][];
};

export type ActionPreview = {
  verb: string; // "Create task", "Delete task", ...
  title: string; // the task or category name
  lines: PreviewLine[];
  danger?: boolean;
  /** Boards: how the drawing, or the changed board, will look. */
  drawing?: DrawingPreview;
  /** Notes: what the note loses and gains. Boards: what happens to each item. */
  diff?: DiffLine[];
  /** Changes to a board: which one was shown. */
  board?: { id: string };
  /** Changes to a note: which one was shown, and its version then. */
  note?: { id: string; version: number; /** edit_board: whose picture in the note changes too. */ diagram?: string };
};

export type ActionStatus = "pending" | "approved" | "rejected" | "auto" | "failed" | "undone";

export type ActionRow = {
  id: string;
  message_id: string;
  call_id: string;
  tool: string;
  input: Record<string, unknown>;
  preview: ActionPreview | null;
  status: ActionStatus;
  result: { ok: boolean; message: string; task_id?: string; board_id?: string; note_id?: string } | null;
  activity_id: string | null;
};

export const CATEGORY_COLORS: Record<string, { label: string; hex: string }> = {
  slate: { label: "Slate", hex: "#64748b" },
  red: { label: "Red", hex: "#ef4444" },
  orange: { label: "Orange", hex: "#f97316" },
  amber: { label: "Amber", hex: "#f59e0b" },
  green: { label: "Green", hex: "#22c55e" },
  teal: { label: "Teal", hex: "#14b8a6" },
  blue: { label: "Blue", hex: "#3b82f6" },
  indigo: { label: "Indigo", hex: "#6366f1" },
  violet: { label: "Violet", hex: "#8b5cf6" },
  pink: { label: "Pink", hex: "#ec4899" },
};

export function categoryHex(color: string | undefined | null) {
  return CATEGORY_COLORS[color ?? "slate"]?.hex ?? CATEGORY_COLORS.slate.hex;
}
