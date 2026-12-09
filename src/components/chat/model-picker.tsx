"use client";

import { DropdownMenu } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { MODELS, findModel } from "@/lib/ai/models";

const PROVIDER_COLOR: Record<string, string> = {
  anthropic: "#d97757",
  gemini: "#4f8df5",
};

export function ModelPicker({
  value,
  available,
  onChange,
}: {
  value: string;
  available: string[];
  onChange: (key: string) => void;
}) {
  const current = findModel(value);
  const providers = [...new Set(MODELS.map((m) => m.providerLabel))];

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          className="inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted"
          aria-label="Choose AI model"
        >
          <span className="size-2 rounded-full" style={{ background: PROVIDER_COLOR[current.provider] ?? "#888" }} />
          {current.label}
          <ChevronDown className="size-3.5 opacity-60" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          className="z-50 w-72 rounded-2xl border border-border bg-card p-1.5 shadow-card"
        >
          {providers.map((provider, i) => (
            <DropdownMenu.Group key={provider}>
              {i > 0 && <DropdownMenu.Separator className="my-1.5 h-px bg-border" />}
              <DropdownMenu.Label className="px-2.5 pt-1 pb-1 text-[11px] font-semibold tracking-wider text-subtle-foreground uppercase">
                {provider}
              </DropdownMenu.Label>
              {MODELS.filter((m) => m.providerLabel === provider).map((m) => {
                const enabled = available.includes(m.key);
                return (
                  <DropdownMenu.Item
                    key={m.key}
                    disabled={!enabled}
                    onSelect={() => onChange(m.key)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 outline-none data-disabled:cursor-not-allowed data-disabled:opacity-45 data-highlighted:bg-muted",
                    )}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: PROVIDER_COLOR[m.provider] ?? "#888" }} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-foreground">{m.label}</p>
                      <p className="text-[12px] text-muted-foreground">{enabled ? m.hint : "API key not set"}</p>
                    </div>
                    {m.key === current.key && <Check className="size-4 text-accent" />}
                  </DropdownMenu.Item>
                );
              })}
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
