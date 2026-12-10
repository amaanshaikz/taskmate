import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendToDevices, type Subscription } from "@/lib/notify/push";
import { digestMessage, reminderBody } from "@/lib/notify/messages";

// Called every minute by the Supabase scheduler (see supabase/notifications-schedule.sql).
// Sends reminders before tasks and the morning summary.
// Each item is marked as sent in the database *before* sending, in one step,
// so overlapping runs never send the same thing twice.

export const maxDuration = 30;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization") ?? "";
  if (!secret) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const sb = createAdminClient();
  const [{ data: reminders, error: rErr }, { data: digests, error: dErr }] = await Promise.all([
    sb.rpc("claim_due_reminders"),
    sb.rpc("claim_due_digests"),
  ]);
  if (rErr || dErr) {
    console.error("notify claim failed", rErr?.message ?? dErr?.message);
    return Response.json({ error: rErr?.message ?? dErr?.message }, { status: 500 });
  }

  const rem = (reminders ?? []) as { task_id: string; user_id: string; title: string; due_at: string; timezone: string }[];
  const dig = (digests ?? []) as { user_id: string; timezone: string; local_date: string }[];
  const userIds = [...new Set([...rem.map((r) => r.user_id), ...dig.map((d) => d.user_id)])];
  if (!userIds.length) return Response.json({ reminders: 0, digests: 0 });

  const { data: subRows } = await sb
    .from("push_subscriptions")
    .select("id,user_id,endpoint,p256dh,auth")
    .in("user_id", userIds);
  const devices = new Map<string, Subscription[]>();
  for (const s of subRows ?? []) devices.set(s.user_id, [...(devices.get(s.user_id) ?? []), s]);

  const jobs: Promise<number>[] = [];

  for (const r of rem) {
    jobs.push(
      sendToDevices(sb, devices.get(r.user_id) ?? [], {
        title: r.title,
        body: reminderBody(r.due_at, r.timezone),
        url: "/today",
        tag: `task-${r.task_id}`,
      }),
    );
  }

  for (const d of dig) {
    // Open top-level tasks due up to the end of today (overdue ones included).
    const { data: tasks } = await sb
      .from("tasks")
      .select("title,due_at,all_day")
      .eq("user_id", d.user_id)
      .neq("status", "done")
      .is("parent_id", null)
      .not("due_at", "is", null)
      .lte("due_at", new Date(Date.now() + 36 * 3600 * 1000).toISOString());
    const msg = digestMessage((tasks ?? []) as { title: string; due_at: string; all_day: boolean }[], d.local_date, d.timezone);
    if (msg) {
      jobs.push(sendToDevices(sb, devices.get(d.user_id) ?? [], { ...msg, url: "/today", tag: "digest" }));
    }
  }

  const sent = (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
  return Response.json({ reminders: rem.length, digests: dig.length, sent });
}
