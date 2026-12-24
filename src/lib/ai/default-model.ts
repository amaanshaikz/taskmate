import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import { availableModelKeys } from "./registry";
import { DEFAULT_MODEL, findModel } from "./models";

/** The model a new chat starts with: the user's default, if its provider is set up. */
export async function defaultModel(sb: Supabase, userId: string) {
  const { data } = await sb.from("profiles").select("default_model").eq("id", userId).maybeSingle();
  const available = availableModelKeys();
  const preferred = findModel(data?.default_model ?? DEFAULT_MODEL).key;
  return { available, modelKey: available.includes(preferred) ? preferred : (available[0] ?? preferred) };
}
