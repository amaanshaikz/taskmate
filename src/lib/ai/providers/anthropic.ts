import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  fileParts,
  toolCallsAsText,
  toolResultsAsText,
  userText,
  type ChatEntry,
  type ProviderAdapter,
  type ToolCall,
  type TurnResult,
  type TurnStop,
} from "../types";

// Claude adapter (official Anthropic SDK).
// Uses the beta Messages endpoint for server-side refusal fallbacks.

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

let client: Anthropic | null = null;
function getClient() {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

function userContent(
  e: Extract<ChatEntry, { role: "user" }>,
  files: Record<string, string>,
): string | Anthropic.Beta.BetaContentBlockParam[] {
  if (!e.attachments?.length) return userText(e);
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = fileParts(e, files).map((f) => {
    if (f.kind === "text") return { type: "text", text: f.text };
    if (f.kind === "pdf") {
      return {
        type: "document",
        title: f.name,
        source: { type: "base64", media_type: "application/pdf", data: f.data },
      };
    }
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: f.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
        data: f.data,
      },
    };
  });
  // Files first, then the question, as Claude reads best that way.
  blocks.push({ type: "text", text: userText(e) });
  return blocks;
}

/**
 * Claude's thinking is only valid after exactly the instructions, tools and messages it was
 * written for. Those change here (new app versions, older page copies left out), so thinking
 * is sent back only for the turn in progress, where it's needed to finish a round of tools.
 */
function toMessages(history: ChatEntry[], files: Record<string, string>): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  const turnStart = history.findLastIndex((e) => e.role === "user");
  for (const [i, e] of history.entries()) {
    if (e.role === "user") {
      out.push({ role: "user", content: userContent(e, files) });
    } else if (e.role === "assistant") {
      const sameProvider = e.provider === "anthropic" && Array.isArray(e.raw);
      const cleanStop = e.stop === "end" || e.stop === "tool_calls";
      if (sameProvider && cleanStop) {
        const raw = e.raw as Anthropic.Beta.BetaContentBlockParam[];
        const content = i > turnStart ? raw : raw.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
        out.push({ role: "assistant", content: content.length ? content : "(no reply)" });
      } else {
        const text = [e.text, toolCallsAsText(e.toolCalls)].filter(Boolean).join("\n");
        out.push({ role: "assistant", content: text || "(no reply)" });
      }
    } else if (e.provider === "anthropic") {
      out.push({
        role: "user",
        content: e.results.map((r) => ({
          type: "tool_result" as const,
          tool_use_id: r.callId,
          content: r.output,
          is_error: r.isError ?? false,
        })),
      });
    } else {
      out.push({ role: "user", content: toolResultsAsText(e.results) });
    }
  }
  return out;
}

function mapStop(reason: string | null, hasTools: boolean): TurnStop {
  switch (reason) {
    case "tool_use":
      return "tool_calls";
    case "refusal":
      return "refusal";
    case "max_tokens":
      return "max_tokens";
    default:
      return hasTools ? "tool_calls" : "end";
  }
}

function friendlyError(err: unknown): Error {
  if (err instanceof Anthropic.AuthenticationError) {
    return new Error("Your Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env (or .env.local), or in Vercel for the live site.");
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new Error("Your Anthropic account can't use this model.");
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new Error("This Claude model isn't available to your account.");
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new Error("Claude is rate limited right now. Try again in a moment.");
  }
  if (err instanceof Anthropic.APIError) {
    return new Error(`Claude API error (${err.status ?? "network"}): ${err.message}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export const anthropicAdapter: ProviderAdapter = {
  id: "anthropic",

  isConfigured() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  },

  async runTurn({ model, system, history, tools, files, onText, signal }): Promise<TurnResult> {
    const withFallback = FALLBACK_MODELS.has(model);
    const request = (dropStaleThinking: boolean) => {
      const betas = [
        ...(withFallback ? ["server-side-fallback-2026-07-01" as const] : []),
        ...(dropStaleThinking ? ["thinking-binding-controls-2026-08-01" as const] : []),
      ];
      const stream = getClient().beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          // The instructions and tools are the same in every chat, so they get a cache entry of their own.
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          cache_control: { type: "ephemeral" },
          output_config: { effort: "medium" },
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
            eager_input_streaming: true,
          })),
          messages: toMessages(history, files),
          ...(dropStaleThinking
            ? { thinking: { type: "adaptive" as const, block_binding: { prefix_mismatch_behavior: "drop_block" as const } } }
            : {}),
          ...(withFallback ? { fallbacks: "default" as const } : {}),
          ...(betas.length ? { betas } : {}),
        },
        { signal },
      );
      stream.on("text", (delta) => onText(delta));
      return stream.finalMessage();
    };
    try {
      const message = await request(false).catch((err) => {
        // The app was updated while this turn waited for approval: carry on without its thinking.
        if (err instanceof Anthropic.BadRequestError && err.message.includes("bound to a different conversation")) return request(true);
        throw err;
      });

      const text = message.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");

      const toolCalls: ToolCall[] = message.content
        .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
        .map((b) => ({
          id: b.id,
          name: b.name,
          input: (b.input ?? {}) as Record<string, unknown>,
        }));

      const stop = mapStop(message.stop_reason, toolCalls.length > 0);
      return {
        text,
        // Never run tools from a refused or truncated turn.
        toolCalls: stop === "tool_calls" ? toolCalls : [],
        raw: message.content,
        stop,
      };
    } catch (err) {
      throw friendlyError(err);
    }
  },
};
