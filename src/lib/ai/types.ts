// Provider-neutral chat types. Every AI provider adapter converts to and from
// these, so the rest of the app never depends on one vendor's SDK.
import { kindOf, type Attachment } from "@/lib/attachments";

export type ToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

export type ToolResult = {
  callId: string;
  name: string;
  output: string;
  isError?: boolean;
};

/** One stored conversation entry (the `content` column of `messages`). */
export type ChatEntry =
  | {
      role: "user";
      text: string;
      /** Date, timezone and categories at the time of the message. */
      context?: string;
      /** Files the user attached (images, PDFs, text files). */
      attachments?: Attachment[];
      /** A Plan board sent with the message (its outline is in `context`). */
      board?: BoardRef;
      /** The note open beside the chat (its text is in `context`). */
      note?: NoteRef;
    }
  | {
      role: "assistant";
      text: string;
      toolCalls: ToolCall[];
      provider: string;
      model: string;
      /**
       * The provider's own message content, kept unchanged so it can be sent
       * back to the same provider (needed for thinking blocks and signatures).
       */
      raw?: unknown;
      stop?: TurnStop;
    }
  | {
      role: "tool";
      /** Provider of the assistant turn these results answer. */
      provider: string;
      results: ToolResult[];
    };

/** JSON-schema tool definition handed to every provider. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type TurnStop = "end" | "tool_calls" | "refusal" | "max_tokens" | "error";

export type TurnResult = {
  text: string;
  toolCalls: ToolCall[];
  raw: unknown;
  stop: TurnStop;
};

export type RunTurnOptions = {
  model: string;
  system: string;
  history: ChatEntry[];
  tools: ToolSpec[];
  /** Contents of attached files, base64, by storage path. Missing = couldn't load. */
  files: Record<string, string>;
  /** Called with each new piece of text while the model is writing. */
  onText: (delta: string) => void;
  signal?: AbortSignal;
};

/** Implement this to add a new AI provider. */
export interface ProviderAdapter {
  id: string;
  /** True when the provider's API key is set on the server. */
  isConfigured(): boolean;
  runTurn(opts: RunTurnOptions): Promise<TurnResult>;
}

/** Helpers for adapters that receive history written by another provider. */
/** A board attached to a chat message: the whole board, or the items selected on it. */
export type BoardRef = { id: string; title: string; count: number; selected: boolean };

/** A note sent with a chat message, and the part that was highlighted in it. */
export type NoteRef = { id: string; title: string; selection?: string };

export function userText(entry: Extract<ChatEntry, { role: "user" }>) {
  return entry.context ? `${entry.text}\n\n<context>\n${entry.context}\n</context>` : entry.text;
}

/**
 * One attached file, ready for a provider: images and PDFs as base64 data,
 * text files as plain text, and a note when the file couldn't be loaded.
 */
export type FilePart =
  | { kind: "image" | "pdf"; name: string; mimeType: string; data: string }
  | { kind: "text"; text: string };

export function fileParts(entry: Extract<ChatEntry, { role: "user" }>, files: Record<string, string>): FilePart[] {
  return (entry.attachments ?? []).map((a): FilePart => {
    const data = files[a.path];
    const kind = kindOf(a.type);
    if (!data || !kind) return { kind: "text", text: `[Attached file "${a.name}" could not be loaded]` };
    if (kind === "text") {
      const body = Buffer.from(data, "base64").toString("utf8");
      return { kind: "text", text: `<file name="${a.name}">\n${body}\n</file>` };
    }
    return { kind, name: a.name, mimeType: a.type, data };
  });
}

export function toolCallsAsText(calls: ToolCall[]) {
  return calls.map((c) => `[Called ${c.name} with ${JSON.stringify(c.input)}]`).join("\n");
}

export function toolResultsAsText(results: ToolResult[]) {
  return results
    .map((r) => `[Result of ${r.name}${r.isError ? " (error)" : ""}: ${r.output}]`)
    .join("\n");
}
