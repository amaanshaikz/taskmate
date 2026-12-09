import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { getCategories } from "@/lib/data";
import { availableModelKeys } from "@/lib/ai/registry";
import { DEFAULT_MODEL } from "@/lib/ai/models";
import type { Profile } from "@/lib/types";
import { SettingsView } from "./settings-view";

export const metadata: Metadata = { title: "Settings" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function SettingsPage() {
  const { supabase, user } = await requireUser();
  const [categories, { data: profile }] = await Promise.all([
    getCategories(supabase),
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
  ]);
  const p = (profile ?? {
    id: user.id,
    timezone: "UTC",
    default_model: DEFAULT_MODEL,
    auto_approve: false,
  }) as Profile;

  return (
    <SettingsView
      email={user.email ?? ""}
      profile={p}
      categories={categories}
      available={availableModelKeys()}
    />
  );
}
