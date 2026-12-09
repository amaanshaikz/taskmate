import "server-only";
import { anthropicAdapter } from "./providers/anthropic";
import { geminiAdapter } from "./providers/gemini";
import { MODELS, findModel } from "./models";
import type { ProviderAdapter } from "./types";

// Register providers here. Adding one = import its adapter + one line.
const PROVIDERS: Record<string, ProviderAdapter> = {
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
};

export function getProvider(id: string): ProviderAdapter {
  const p = PROVIDERS[id];
  if (!p) throw new Error(`Unknown AI provider: ${id}`);
  return p;
}

/** Model keys whose provider has an API key set (for the picker). */
export function availableModelKeys(): string[] {
  return MODELS.filter((m) => PROVIDERS[m.provider]?.isConfigured()).map((m) => m.key);
}

export function resolveModel(key: string | null | undefined) {
  const option = findModel(key);
  return { option, adapter: getProvider(option.provider) };
}
