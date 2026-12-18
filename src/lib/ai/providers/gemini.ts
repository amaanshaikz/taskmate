import "server-only";
import { ApiError, GoogleGenAI, type Content, type Part } from "@google/genai";
import {
  fileParts,
  toolCallsAsText,
  toolResultsAsText,
  userText,
  type ChatEntry,
  type ProviderAdapter,
  type ToolCall,
  type TurnResult,
} from "../types";

// Gemini adapter (official Google Gen AI SDK, generateContent API).

let client: GoogleGenAI | null = null;
function getClient() {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

function toContents(history: ChatEntry[], files: Record<string, string>): Content[] {
  const out: Content[] = [];
  for (const e of history) {
    if (e.role === "user") {
      const parts: Part[] = fileParts(e, files).map((f) =>
        f.kind === "text" ? { text: f.text } : { inlineData: { mimeType: f.mimeType, data: f.data } },
      );
      parts.push({ text: userText(e) });
      out.push({ role: "user", parts });
    } else if (e.role === "assistant") {
      const sameProvider = e.provider === "gemini" && e.raw && typeof e.raw === "object";
      if (sameProvider && (e.stop === "end" || e.stop === "tool_calls")) {
        // Sent back unchanged so thought signatures stay valid.
        out.push(e.raw as Content);
      } else {
        const text = [e.text, toolCallsAsText(e.toolCalls)].filter(Boolean).join("\n");
        out.push({ role: "model", parts: [{ text: text || "(no reply)" }] });
      }
    } else if (e.provider === "gemini") {
      out.push({
        role: "user",
        parts: e.results.map((r) => ({
          functionResponse: {
            id: r.callId,
            name: r.name,
            response: r.isError ? { error: r.output } : { output: r.output },
          },
        })),
      });
    } else {
      out.push({ role: "user", parts: [{ text: toolResultsAsText(e.results) }] });
    }
  }
  return out;
}

function friendlyError(err: unknown): Error {
  if (err instanceof ApiError) {
    if (err.status === 400 && /api key/i.test(err.message)) {
      return new Error("Your Gemini API key was rejected. Check GEMINI_API_KEY in .env (or .env.local), or in Vercel for the live site.");
    }
    if (err.status === 401 || err.status === 403) {
      return new Error("Your Gemini API key was rejected. Check GEMINI_API_KEY in .env (or .env.local), or in Vercel for the live site.");
    }
    if (err.status === 404) return new Error("This Gemini model isn't available to your key.");
    if (err.status === 429) return new Error("Gemini is rate limited right now. Try again in a moment.");
    return new Error(`Gemini API error (${err.status}): ${err.message}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",

  isConfigured() {
    return Boolean(process.env.GEMINI_API_KEY);
  },

  async runTurn({ model, system, history, tools, files, onText, signal }): Promise<TurnResult> {
    try {
      const response = await getClient().models.generateContent({
        model,
        contents: toContents(history, files),
        config: {
          systemInstruction: system,
          abortSignal: signal,
          tools: [
            {
              functionDeclarations: tools.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.parameters,
              })),
            },
          ],
        },
      });

      const candidate = response.candidates?.[0];
      const content: Content = candidate?.content ?? { role: "model", parts: [] };
      const parts: Part[] = content.parts ?? [];

      const text = parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("");

      const toolCalls: ToolCall[] = parts
        .filter((p) => p.functionCall?.name)
        .map((p, i) => ({
          id: p.functionCall!.id || `call_${Date.now().toString(36)}_${i}`,
          name: p.functionCall!.name!,
          input: (p.functionCall!.args ?? {}) as Record<string, unknown>,
        }));

      // Keep our generated ids on the stored parts so results can be matched.
      let k = 0;
      for (const p of parts) {
        if (p.functionCall?.name) p.functionCall.id = toolCalls[k++].id;
      }

      if (text) onText(text);

      const reason = candidate?.finishReason;
      const blocked =
        !candidate || reason === "SAFETY" || reason === "PROHIBITED_CONTENT" || reason === "BLOCKLIST";
      if (blocked) return { text, toolCalls: [], raw: content, stop: "refusal" };
      if (reason === "MAX_TOKENS") return { text, toolCalls: [], raw: content, stop: "max_tokens" };

      return {
        text,
        toolCalls,
        raw: { role: "model", parts },
        stop: toolCalls.length ? "tool_calls" : "end",
      };
    } catch (err) {
      throw friendlyError(err);
    }
  },
};
