"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { sendToDevices } from "@/lib/notify/push";

// Server actions for the Notifications section in Settings.
// All run as the signed-in user, so row-level security applies.

type Result = { ok: true; sent?: number } | { ok: false; error: string };

async function sb() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  return { client, user };
}

const Sub = z.object({
  endpoint: z.string().url().max(1000),
  p256dh: z.string().min(1).max(200),
  auth: z.string().min(1).max(100),
  label: z.string().max(60),
});

export async function saveSubscriptionAction(input: z.infer<typeof Sub>): Promise<Result> {
  const parsed = Sub.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid device data" };
  const { client, user } = await sb();
  const { error } = await client
    .from("push_subscriptions")
    .upsert({ ...parsed.data, user_id: user.id }, { onConflict: "endpoint" });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function removeSubscriptionAction(by: { id?: string; endpoint?: string }): Promise<Result> {
  const { client } = await sb();
  let q = client.from("push_subscriptions").delete();
  if (by.id) q = q.eq("id", by.id);
  else if (by.endpoint) q = q.eq("endpoint", by.endpoint);
  else return { ok: false, error: "Nothing to remove" };
  const { error } = await q;
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function sendTestNotificationAction(): Promise<Result> {
  const { client } = await sb();
  const { data: subs, error } = await client.from("push_subscriptions").select("id,endpoint,p256dh,auth");
  if (error) return { ok: false, error: error.message };
  if (!subs?.length) return { ok: false, error: "No devices have notifications turned on yet." };
  try {
    const sent = await sendToDevices(client, subs, {
      title: "Taskmate",
      body: "Notifications are working. You'll get reminders here.",
      url: "/today",
      tag: "test",
    });
    return sent ? { ok: true, sent } : { ok: false, error: "No device accepted it. Try turning notifications off and on again." };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

const Settings = z.object({
  digest_enabled: z.boolean().optional(),
  digest_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  remind_before_min: z.number().int().min(0).max(1440).nullable().optional(),
});

export async function updateNotifySettingsAction(input: z.infer<typeof Settings>): Promise<Result> {
  const parsed = Settings.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid settings" };
  const { client, user } = await sb();
  const { error } = await client.from("profiles").update(parsed.data).eq("id", user.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
