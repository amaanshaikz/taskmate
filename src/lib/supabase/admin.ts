import "server-only";
import { createClient } from "@supabase/supabase-js";

// Full-access Supabase client: skips row-level security.
// ONLY for the notification sender (/api/cron/notify), which runs with nobody
// signed in. Everything else uses the signed-in user's client.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
