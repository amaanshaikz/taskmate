"use client";

import { useEffect } from "react";
import { currentSubscription, deviceLabel, registerServiceWorker, subscriptionData } from "@/lib/notify/client";
import { saveSubscriptionAction } from "@/app/(app)/notify-actions";

/**
 * Registers the service worker, and once per app open re-saves this device's
 * push subscription, since browsers sometimes replace it on their own.
 */
export function NotifySync() {
  useEffect(() => {
    (async () => {
      try {
        await registerServiceWorker();
        if (sessionStorage.getItem("tm-push-synced")) return;
        sessionStorage.setItem("tm-push-synced", "1");
        if (!("Notification" in window) || Notification.permission !== "granted") return;
        const sub = await currentSubscription();
        if (sub) await saveSubscriptionAction({ ...subscriptionData(sub), label: deviceLabel() });
      } catch {
        // Notifications are optional; never break the app over them.
      }
    })();
  }, []);
  return null;
}
