"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { BoardContentSchema, sanitize } from "@/lib/board";

// Manual board edits (no approval needed, like editing a task by hand).
// Row-level security keeps every query to the signed-in user's own boards.

async function sb() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  return client;
}

const Title = z.string().trim().min(1).max(80);
const Id = z.uuid();

function missingTable(message: string) {
  return /boards/.test(message) && /(does not exist|schema cache|not find)/i.test(message);
}

function friendly(message: string) {
  if (missingTable(message)) return "Boards aren't set up yet: run supabase/migrations/005_boards.sql in Supabase.";
  if (/boards_size/.test(message)) return "This board is too big to save. Split it into two boards.";
  return message;
}

export async function createBoardAction(
  title?: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const client = await sb();
  const parsed = Title.safeParse(title?.trim() ? title : "Untitled board");
  if (!parsed.success) return { ok: false, error: "Please use a shorter title" };
  const { data, error } = await client.from("boards").insert({ title: parsed.data }).select("id").single();
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/plan");
  return { ok: true, id: data.id as string };
}

export async function renameBoardAction(id: string, title: string): Promise<{ ok: boolean; error?: string }> {
  const client = await sb();
  const parsed = Title.safeParse(title);
  if (!Id.safeParse(id).success || !parsed.success) return { ok: false, error: "Please use a title of 1–80 characters" };
  const { error } = await client.from("boards").update({ title: parsed.data }).eq("id", id);
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/plan");
  return { ok: true };
}

export async function deleteBoardAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const client = await sb();
  if (!Id.safeParse(id).success) return { ok: false, error: "Board not found" };
  const { error } = await client.from("boards").delete().eq("id", id);
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/plan");
  return { ok: true };
}

export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; conflict: true }
  | { ok: false; conflict?: false; error: string; gone?: boolean };

/**
 * Saves the board if nobody saved it since `version` (another device, another tab).
 * With `version: null` it overwrites whatever is there ("keep my version").
 * Autosave: no revalidation, so the open canvas isn't re-rendered.
 */
export async function saveBoardAction(
  id: string,
  version: number | null,
  content: { nodes: unknown; edges: unknown },
): Promise<SaveResult> {
  const client = await sb();
  if (!Id.safeParse(id).success) return { ok: false, error: "Board not found", gone: true };
  const parsed = BoardContentSchema.safeParse(content);
  if (!parsed.success) return { ok: false, error: "Some of this board couldn't be saved (too many items or text too long)." };
  const clean = sanitize(parsed.data.nodes, parsed.data.edges);

  let expected = version;
  if (expected === null) {
    const { data } = await client.from("boards").select("version").eq("id", id).maybeSingle();
    if (!data) return { ok: false, error: "This board was deleted.", gone: true };
    expected = data.version as number;
  }

  const { data, error } = await client
    .from("boards")
    .update({ nodes: clean.nodes, edges: clean.edges, version: expected + 1 })
    .eq("id", id)
    .eq("version", expected)
    .select("version")
    .maybeSingle();
  if (error) return { ok: false, error: friendly(error.message) };
  if (data) return { ok: true, version: data.version as number };

  // Nothing updated: either the board is gone, or someone saved a newer version.
  const { data: still } = await client.from("boards").select("id").eq("id", id).maybeSingle();
  if (!still) return { ok: false, error: "This board was deleted.", gone: true };
  return { ok: false, conflict: true };
}
