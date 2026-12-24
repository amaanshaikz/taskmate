"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ATTACHMENT_BUCKET } from "@/lib/attachments";
import { createClient } from "@/lib/supabase/server";
import { FILE_SCHEME, MAX_CONTENT_BYTES, MAX_TITLE, byteLength, diagramBlock, type Diagram } from "@/lib/note";
import { boardDiagram, changeNote, createNote, noteError } from "@/lib/note-store";
import type { SaveResult } from "@/components/use-autosave";

// Manual note edits (no approval needed, like editing a task by hand).
// Row-level security keeps every query to the signed-in user's own notes.

async function sb() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  return client;
}

const Id = z.uuid();
/** Images pasted in a note: <user id>/<random id>/image.<type> */
const NOTE_IMAGE = new RegExp(`${FILE_SCHEME}([0-9a-f-]{36}/[0-9a-f-]{36}/image\\.[a-z]+)`, "g");
const Title = z.string().trim().min(1).max(MAX_TITLE);
type Created = { ok: true; id: string } | { ok: false; error: string };

export async function createNoteAction(): Promise<Created> {
  const client = await sb();
  try {
    const note = await createNote(client, "Untitled note", "");
    revalidatePath("/notes");
    return { ok: true, id: note.id };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function renameNoteAction(id: string, title: string): Promise<{ ok: boolean; error?: string }> {
  const client = await sb();
  const parsed = Title.safeParse(title);
  if (!Id.safeParse(id).success || !parsed.success) return { ok: false, error: `Please use a title of 1–${MAX_TITLE} characters` };
  try {
    // Through changeNote, so an open editor notices the new title instead of overwriting it.
    await changeNote(client, id, () => ({ title: parsed.data }));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  revalidatePath("/notes");
  return { ok: true };
}

export async function deleteNoteAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const client = await sb();
  if (!Id.safeParse(id).success) return { ok: false, error: "Note not found" };
  const { data: gone, error } = await client.from("notes").delete().eq("id", id).select("content");
  if (error) return { ok: false, error: noteError(error.message) };
  await deleteImages(client, gone?.[0]?.content ?? "");
  revalidatePath("/notes");
  return { ok: true };
}

/** Deletes a deleted note's pasted images, except any that were copied to another note. */
async function deleteImages(client: Awaited<ReturnType<typeof sb>>, content: string) {
  const paths = [...new Set(Array.from(content.matchAll(NOTE_IMAGE), (m) => m[1]))];
  const unused = await Promise.all(
    paths.map(async (path) => {
      const { data, error } = await client.from("notes").select("id").like("content", `%${path}%`).limit(1);
      return !error && data.length === 0 ? path : null; // when unsure, keep it
    }),
  );
  const remove = unused.filter((p) => p !== null);
  if (!remove.length) return;
  const { error } = await client.storage.from(ATTACHMENT_BUCKET).remove(remove);
  if (error) console.error("Couldn't delete a note's images:", error.message);
}

/**
 * Saves the note if nobody saved it since `version`. With `version: null` it
 * overwrites whatever is there ("Keep mine"). No revalidation: it's autosave.
 */
export async function saveNoteAction(
  id: string,
  version: number | null,
  note: { title: string; content: string },
): Promise<SaveResult> {
  const client = await sb();
  if (!Id.safeParse(id).success) return { ok: false, error: "Note not found", gone: true };
  const parsed = z.object({ title: z.string().max(MAX_TITLE), content: z.string() }).safeParse(note);
  if (!parsed.success) return { ok: false, error: "This note couldn't be saved." };
  if (byteLength(parsed.data.content) > MAX_CONTENT_BYTES) {
    return { ok: false, error: "This note is too long to save. Split it into two notes." };
  }

  let expected = version;
  if (expected === null) {
    const { data } = await client.from("notes").select("version").eq("id", id).maybeSingle();
    if (!data) return { ok: false, error: "This note was deleted.", gone: true };
    expected = data.version as number;
  }
  const { data, error } = await client
    .from("notes")
    .update({ title: parsed.data.title.trim() || "Untitled note", content: parsed.data.content, version: expected + 1 })
    .eq("id", id)
    .eq("version", expected)
    .select("version")
    .maybeSingle();
  if (error) return { ok: false, error: noteError(error.message) };
  if (data) return { ok: true, version: data.version as number };

  // Nothing updated: either the note is gone, or someone saved a newer version.
  const { data: still } = await client.from("notes").select("id").eq("id", id).maybeSingle();
  if (!still) return { ok: false, error: "This note was deleted.", gone: true };
  return { ok: false, conflict: true };
}

/** A snapshot of a board, for the editor to insert. */
export async function boardDiagramAction(boardId: string, items?: string[]): Promise<{ ok: true; diagram: Diagram } | { ok: false; error: string }> {
  const client = await sb();
  const only = z.array(z.string().min(1).max(64)).max(2000).optional().safeParse(items);
  if (!Id.safeParse(boardId).success || !only.success) return { ok: false, error: "Board not found" };
  try {
    const diagram = await boardDiagram(client, boardId, only.data);
    if (!diagram) return { ok: false, error: "That board no longer exists." };
    if (!diagram.nodes.length) return { ok: false, error: "That board is empty." };
    return { ok: true, diagram };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** "Add to note" on a board: puts the board (or the selected items) at the end of a note, or in a new one. */
export async function addBoardToNoteAction(input: { boardId: string; items?: string[]; noteId?: string }): Promise<Created> {
  const client = await sb();
  const parsed = z
    .object({ boardId: Id, items: z.array(z.string().min(1).max(64)).max(2000).optional(), noteId: Id.optional() })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Couldn't add that to a note." };
  const { boardId, items, noteId } = parsed.data;
  try {
    const diagram = await boardDiagram(client, boardId, items);
    if (!diagram?.nodes.length) return { ok: false, error: "There's nothing on this board to add yet." };
    const block = diagramBlock(diagram);
    const id = noteId
      ? (await changeNote(client, noteId, (n) => ({ content: `${n.content.trimEnd()}\n\n${block}`.trim() }))).after.id
      : (await createNote(client, diagram.title, block)).id;
    revalidatePath("/notes");
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
