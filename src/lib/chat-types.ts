// Shapes shared by the chat API (server) and the chat UI (client).
import type { ActionRow } from "@/lib/types";
import type { Attachment } from "@/lib/attachments";
import type { BoardRef } from "@/lib/ai/types";

export type UIMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  model?: string;
  /** Tool call ids, in order, so action cards render under the right message. */
  callIds: string[];
  notice?: string;
  /** User messages only. `url` is a short-lived link for showing images. */
  attachments?: (Attachment & { url?: string })[];
  /** User messages only: a Plan board sent along. */
  board?: BoardRef;
};

export type ChatEvent =
  | { type: "conversation"; id: string; title: string }
  | { type: "user_saved"; id: string }
  | { type: "assistant_start" }
  | { type: "text"; delta: string }
  | { type: "assistant"; message: UIMessage }
  | { type: "actions"; actions: ActionRow[] }
  | { type: "action_update"; action: ActionRow }
  | { type: "tasks_changed" }
  | { type: "awaiting_approval" }
  | { type: "error"; message: string }
  | { type: "done" };
