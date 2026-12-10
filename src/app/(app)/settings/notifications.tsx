"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Switch } from "radix-ui";
import { Bell, BellOff, Laptop, Loader2, Send, Smartphone, Trash2 } from "lucide-react";
import type { Profile } from "@/lib/types";
import {
  currentSubscription,
  deviceLabel,
  deviceState,
  subscribeDevice,
  subscriptionData,
  type DeviceState,
} from "@/lib/notify/client";
import {
  removeSubscriptionAction,
  saveSubscriptionAction,
  sendTestNotificationAction,
  updateNotifySettingsAction,
} from "@/app/(app)/notify-actions";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";

export type DeviceRow = { id: string; label: string; endpoint: string; created_at: string };

const LEAD_OPTIONS: { value: string; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "0", label: "At the due time" },
  { value: "5", label: "5 minutes before" },
  { value: "10", label: "10 minutes before" },
  { value: "15", label: "15 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
];

const STATE_HINT: Record<DeviceState, string> = {
  unsupported: "This browser can't show notifications. Try Chrome, Edge or Safari.",
  "ios-needs-install":
    "On iPhone, add Taskmate to your Home Screen first: in Safari tap Share → Add to Home Screen, then open it from there.",
  blocked: "Blocked for this site. Allow notifications in your browser's site settings, then reload.",
  off: "Get reminders and your morning summary on this device.",
  on: "This device gets your reminders and morning summary.",
};

export function NotificationsSection({
  profile,
  devices,
  serverReady,
  Row,
}: {
  profile: Profile;
  devices: DeviceRow[];
  serverReady: boolean;
  Row: (p: { label: string; hint?: string; children: React.ReactNode }) => React.ReactNode;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [state, setState] = useState<DeviceState | null>(null);
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [digestOn, setDigestOn] = useState(profile.digest_enabled ?? true);
  const [digestTime, setDigestTime] = useState((profile.digest_time ?? "08:00").slice(0, 5));
  const [lead, setLead] = useState(
    profile.remind_before_min === null ? "off" : String(profile.remind_before_min ?? 15),
  );

  useEffect(() => {
    (async () => {
      setState(await deviceState());
      setThisEndpoint((await currentSubscription())?.endpoint ?? null);
    })();
  }, []);

  function saveSettings(patch: Parameters<typeof updateNotifySettingsAction>[0]) {
    startTransition(async () => {
      const res = await updateNotifySettingsAction(patch);
      if (!res.ok) setMessage({ ok: false, text: res.error });
    });
  }

  async function run(fn: () => Promise<string | void>) {
    setWorking(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ ok: true, text });
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    } finally {
      setState(await deviceState());
      setThisEndpoint((await currentSubscription())?.endpoint ?? null);
      setWorking(false);
      router.refresh();
    }
  }

  const turnOn = () =>
    run(async () => {
      const sub = await subscribeDevice();
      const res = await saveSubscriptionAction({ ...subscriptionData(sub), label: deviceLabel() });
      if (!res.ok) throw new Error(res.error);
      return "Notifications are on for this device.";
    });

  const turnOff = () =>
    run(async () => {
      const sub = await currentSubscription();
      if (sub) {
        await removeSubscriptionAction({ endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
    });

  const test = () =>
    run(async () => {
      const res = await sendTestNotificationAction();
      if (!res.ok) throw new Error(res.error);
      return `Sent to ${res.sent} device${res.sent === 1 ? "" : "s"}.`;
    });

  return (
    <>
      <Row label="This device" hint={serverReady ? (state ? STATE_HINT[state] : "Checking…") : "Notification keys aren't set on the server yet."}>
        {state === "on" ? (
          <Button variant="outline" onClick={turnOff} disabled={working}>
            {working ? <Loader2 className="animate-spin" /> : <BellOff />} Turn off
          </Button>
        ) : (
          <Button onClick={turnOn} disabled={working || !serverReady || state !== "off"}>
            {working ? <Loader2 className="animate-spin" /> : <Bell />} Turn on
          </Button>
        )}
      </Row>

      <Row label="Morning summary" hint="What's due today, and anything overdue. Skipped when there's nothing.">
        <div className="flex items-center gap-3">
          <Input
            type="time"
            value={digestTime}
            disabled={!digestOn}
            aria-label="Summary time"
            onChange={(e) => setDigestTime(e.target.value)}
            onBlur={() => digestTime && saveSettings({ digest_time: digestTime })}
            className="h-9 w-32"
          />
          <Switch.Root
            checked={digestOn}
            onCheckedChange={(v) => {
              setDigestOn(v);
              saveSettings({ digest_enabled: v });
            }}
            className="relative h-7 w-12 shrink-0 rounded-full bg-border-strong transition-colors data-[state=checked]:bg-accent"
            aria-label="Morning summary"
          >
            <Switch.Thumb className="block size-6 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
          </Switch.Root>
        </div>
      </Row>

      <Row label="Remind me before tasks" hint="For tasks with a time. All-day tasks are in the morning summary.">
        <Select
          value={lead}
          aria-label="Remind me before tasks"
          onChange={(e) => {
            setLead(e.target.value);
            saveSettings({ remind_before_min: e.target.value === "off" ? null : Number(e.target.value) });
          }}
          className="h-9 w-full sm:w-48"
        >
          {LEAD_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Row>

      <div className="px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[14.5px] font-medium">Your devices</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {devices.length ? "Each one gets every notification." : "None yet. Turn on notifications above."}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={test} disabled={working || !devices.length}>
            <Send /> Send a test
          </Button>
        </div>
        {devices.length > 0 && (
          <ul className="mt-3 space-y-1">
            {devices.map((d) => {
              const Icon = /iphone|android|ipad/i.test(d.label) ? Smartphone : Laptop;
              return (
                <li key={d.id} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted/50">
                  <Icon className="size-4 text-muted-foreground" />
                  <span className="flex-1 text-[14px]">
                    {d.label}
                    {d.endpoint === thisEndpoint && <span className="ml-2 text-[12px] text-subtle-foreground">This device</span>}
                  </span>
                  <button
                    aria-label={`Remove ${d.label}`}
                    disabled={working}
                    onClick={() =>
                      run(async () => {
                        if (d.endpoint === thisEndpoint) await (await currentSubscription())?.unsubscribe();
                        await removeSubscriptionAction({ id: d.id });
                      })
                    }
                    className="flex size-8 items-center justify-center rounded-lg text-subtle-foreground hover:bg-danger-soft hover:text-danger"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {message && (
          <p className={`mt-3 rounded-lg px-3 py-2 text-[13px] ${message.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
            {message.text}
          </p>
        )}
      </div>
    </>
  );
}
