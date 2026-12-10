// The list of models shown in the chat's model picker.
// Safe to import from client code (no SDKs here).
//
// To add a model: add a line below.
// To add a provider: write src/lib/ai/providers/<name>.ts and register it in
// src/lib/ai/registry.ts, then add its models here.

export type ModelOption = {
  /** "provider:model-id" */
  key: string;
  provider: string;
  providerLabel: string;
  model: string;
  label: string;
  hint: string;
};

export const MODELS: ModelOption[] = [
  {
    key: "anthropic:claude-opus-5-5",
    provider: "anthropic",
    providerLabel: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    hint: "Smartest, best for planning",
  },
  {
    key: "anthropic:claude-sonnet-5-5",
    provider: "anthropic",
    providerLabel: "Claude",
    model: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    hint: "Fast and capable",
  },
  {
    key: "anthropic:claude-haiku-5-5",
    provider: "anthropic",
    providerLabel: "Claude",
    model: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    hint: "Quickest, lowest cost",
  },
  {
    key: "gemini:gemini-3.8-flash",
    provider: "gemini",
    providerLabel: "Gemini",
    model: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    hint: "Google's fast model",
  },
];

/** Used for new chats and new accounts, and when a saved model no longer exists. */
export const DEFAULT_MODEL = "anthropic:claude-haiku-5-5";

export function findModel(key: string | null | undefined): ModelOption {
  return MODELS.find((m) => m.key === key) ?? MODELS.find((m) => m.key === DEFAULT_MODEL) ?? MODELS[0];
}
