"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Popover, Switch } from "radix-ui";
import { Check, LogOut, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { MODELS } from "@/lib/ai/models";
import { CATEGORY_COLORS, categoryHex, type Category, type Profile } from "@/lib/types";
import {
  createCategoryAction,
  deleteCategoryAction,
  signOutAction,
  updateCategoryAction,
  updateSettingsAction,
} from "@/app/(app)/actions";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { NotificationsSection, type DeviceRow } from "./notifications";

export function SettingsView({
  email,
  profile,
  categories,
  available,
  devices,
  pushReady,
}: {
  email: string;
  profile: Profile;
  categories: Category[];
  available: string[];
  devices: DeviceRow[];
  pushReady: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [model, setModel] = useState(profile.default_model);
  const [askFirst, setAskFirst] = useState(!profile.auto_approve);

  function save(patch: Parameters<typeof updateSettingsAction>[0]) {
    startTransition(async () => {
      await updateSettingsAction(patch);
      router.refresh();
    });
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-6 md:px-8 md:py-10">
        <h1 className="text-[26px] font-semibold tracking-tight max-md:text-[22px]">Settings</h1>

        <Section title="Appearance">
          <Row label="Theme" hint="Follows your device by default.">
            <ThemeToggle withLabels className="w-full sm:w-auto" />
          </Row>
        </Section>

        <Section title="Assistant">
          <Row label="Default model" hint="New chats start with this. You can switch per chat.">
            <div className="grid w-full gap-1.5 sm:w-72">
              {MODELS.map((m) => {
                const enabled = available.includes(m.key);
                const active = model === m.key;
                return (
                  <button
                    key={m.key}
                    disabled={!enabled}
                    onClick={() => {
                      setModel(m.key);
                      save({ default_model: m.key });
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border border-border px-3 py-2 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
                      active && "border-accent bg-accent-soft hover:bg-accent-soft",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium">{m.label}</p>
                      <p className="text-[12px] text-muted-foreground">{enabled ? m.hint : `Add the ${m.providerLabel} API key to use`}</p>
                    </div>
                    {active && <Check className="size-4 text-accent" />}
                  </button>
                );
              })}
            </div>
          </Row>
          <Row
            label="Ask before making changes"
            hint="Recommended. Every task the assistant creates, edits or deletes waits for your Approve."
          >
            <Switch.Root
              checked={askFirst}
              onCheckedChange={(v) => {
                setAskFirst(v);
                save({ auto_approve: !v });
              }}
              disabled={pending}
              className="relative h-7 w-12 shrink-0 rounded-full bg-border-strong transition-colors data-[state=checked]:bg-accent"
              aria-label="Ask before making changes"
            >
              <Switch.Thumb className="block size-6 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
            </Switch.Root>
          </Row>
        </Section>

        <Section title="Notifications" id="notifications">
          <NotificationsSection profile={profile} devices={devices} serverReady={pushReady} Row={Row} />
        </Section>

        <Categories categories={categories} />

        <Section title="Account">
          <Row label="Signed in as" hint={email}>
            <form action={signOutAction}>
              <Button type="submit" variant="outline">
                <LogOut /> Sign out
              </Button>
            </form>
          </Row>
          <Row label="Timezone" hint="Taken from your browser when you chat.">
            <span className="text-[14px] text-muted-foreground">{profile.timezone}</span>
          </Row>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-card">
      <h2 className="border-b border-border px-5 py-3 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-[14.5px] font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          aria-label="Change color"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-muted"
        >
          <span className="size-4 rounded-full ring-2 ring-card" style={{ background: categoryHex(value) }} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          align="start"
          className="z-50 grid grid-cols-5 gap-1.5 rounded-xl border border-border bg-card p-2.5 shadow-card"
        >
          {Object.entries(CATEGORY_COLORS).map(([key, { hex, label }]) => (
            <Popover.Close asChild key={key}>
              <button
                aria-label={label}
                title={label}
                onClick={() => onChange(key)}
                className={cn(
                  "flex size-7 items-center justify-center rounded-full",
                  value === key && "ring-2 ring-foreground/40 ring-offset-2 ring-offset-card",
                )}
                style={{ background: hex }}
              >
                {value === key && <Check className="size-3.5 text-white" strokeWidth={3} />}
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Categories({ categories }: { categories: Category[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [color, setColor] = useState("blue");
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Something went wrong");
      router.refresh();
    });
  }

  return (
    <Section title="Categories" id="categories">
      <div className="px-3 py-2">
        {categories.map((c) => (
          <div key={c.id} className="group flex items-center gap-1 rounded-xl px-1 py-1 hover:bg-muted/50">
            <ColorPicker value={c.color} onChange={(v) => run(() => updateCategoryAction(c.id, { color: v }))} />
            <input
              defaultValue={c.name}
              aria-label="Category name"
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== c.name) run(() => updateCategoryAction(c.id, { name: v }));
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="h-9 min-w-0 flex-1 rounded-lg bg-transparent px-2 text-[14.5px] focus:bg-card focus:ring-2 focus:ring-ring/40 focus:outline-none"
            />
            <button
              aria-label={`Delete ${c.name}`}
              onClick={() => {
                if (confirm(`Delete "${c.name}"? Its tasks stay, without a category.`)) run(() => deleteCategoryAction(c.id));
              }}
              className="flex size-9 items-center justify-center rounded-lg text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger-soft hover:text-danger max-md:opacity-100"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}

        <form
          className="mt-1 flex items-center gap-1 px-1 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            const v = name.trim();
            if (!v) return;
            setName("");
            run(() => createCategoryAction({ name: v, color }));
          }}
        >
          <ColorPicker value={color} onChange={setColor} />
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New category"
            className="h-9 flex-1"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={!name.trim()}>
            <Plus /> Add
          </Button>
        </form>
        {error && <p className="mx-2 mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      </div>
    </Section>
  );
}
