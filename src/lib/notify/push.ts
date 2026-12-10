import "server-only";
import webpush from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";

// Sends web push notifications and removes devices that no longer accept them.

export type PushPayload = {
  title: string;
  body: string;
  /** Page to open when the notification is tapped. */
  url: string;
  /** Same tag = replaces the earlier notification instead of stacking. */
  tag?: string;
};

export type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };

let configured = false;
export function pushConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT,
  );
}
function configure() {
  if (configured) return;
  if (!pushConfigured()) throw new Error("Notification keys are not set (VAPID_* in the environment).");
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT!,
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  configured = true;
}

/** Sends to every device given. Returns how many accepted it. */
export async function sendToDevices(sb: SupabaseClient, subs: Subscription[], payload: PushPayload) {
  configure();
  const body = JSON.stringify(payload);
  const dead: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          body,
          // Drop it if the device stays offline for 4 hours; it'd be stale by then.
          { TTL: 4 * 60 * 60, urgency: "high" },
        );
        sent++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // 404/410: the device unsubscribed or the browser data was cleared.
        if (status === 404 || status === 410) dead.push(s.id);
        else console.error("push failed", status, (err as Error).message);
      }
    }),
  );
  if (dead.length) await sb.from("push_subscriptions").delete().in("id", dead);
  return sent;
}
