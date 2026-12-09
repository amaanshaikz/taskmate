// Provider-neutral chat types. Every AI provider adapter converts to and from
// these, so the rest of the app never depends on one vendor's SDK.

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
export function userText(entry: Extract<ChatEntry, { role: "user" }>) {
  return entry.context ? `${entry.text}\n\n<context>\n${entry.context}\n</context>` : entry.text;
}

export function toolCallsAsText(calls: ToolCall[]) {
  return calls.map((c) => `[Called ${c.name} with ${JSON.stringify(c.input)}]`).join("\n");
}

export function toolResultsAsText(results: ToolResult[]) {
  return results
    .map((r) => `[Result of ${r.name}${r.isError ? " (error)" : ""}: ${r.output}]`)
    .join("\n");
}
