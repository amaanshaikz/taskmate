import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import { MAX_CONTENT_BYTES, MAX_TITLE, byteLength, diagramOutline, excerptOf, findDiagram, makeDiagram, pickItems, replaceDiagram, type Diagram } from "@/lib/note";
import { loadBoard } from "@/lib/board-store";

// Server-side reads and writes of notes, used by the AI and by "Add to note".
// Every write checks the version it started from, the same way the editor saves,
// so a change made somewhere else in the meantime is never overwritten.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LoadedNote = { id: string; title: string; content: string; version: number };

export const NOTES_SETUP = "Notes aren't set up yet: run supabase/migrations/007_notes.sql in Supabase.";

export function missingNotesTable(message: string) {
  return /notes/.test(message) && /(does not exist|schema cache|not find)/i.test(message);
}

export function noteError(message: string) {
  if (missingNotesTable(message)) return NOTES_SETUP;
  if (/notes_size/.test(message)) return "This note is too long to save. Split it into two notes.";
  return message;
}

export async function loadNote(sb: Supabase, id: string): Promise<LoadedNote | null> {
  const { data, error } = await sb.from("notes").select("id,title,content,version").eq("id", id).maybeSingle();
  if (error) throw new Error(noteError(error.message));
  return data as LoadedNote | null;
}

export async function listNotes(sb: Supabase, limit = 50) {
  const { data, error } = await sb
    .from("notes")
    .select("id,title,content,updated_at")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(noteError(error.message));
  return (data ?? []).map((n) => ({
    id: n.id as string,
    title: n.title as string,
    updated_at: n.updated_at as string,
    ...excerptOf(n.content as string),
  }));
}

/** A note from its id or title (exact match first, then partial, newest first). */
export async function findNote(sb: Supabase, ref: string): Promise<LoadedNote | null> {
  const key = ref.trim();
  if (!key) return null;
  if (UUID.test(key)) return loadNote(sb, key);
  const { data, error } = await sb
    .from("notes")
    .select("id,title")
    .ilike("title", `%${key.replace(/[%_]/g, " ")}%`)
    .order("updated_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(noteError(error.message));
  const list = data ?? [];
  const found = list.find((n) => n.title.toLowerCase() === key.toLowerCase()) ?? list[0];
  return found ? loadNote(sb, found.id) : null;
}

function check(content: string) {
  if (byteLength(content) > MAX_CONTENT_BYTES) throw new Error("That would make the note too long. Start a new note for this.");
}

/** Applies `change` to the latest copy and saves it, reloading if someone saved in between. */
export async function changeNote(
  sb: Supabase,
  id: string,
  change: (note: LoadedNote) => { title?: string; content?: string },
): Promise<{ before: LoadedNote; after: LoadedNote }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const before = await loadNote(sb, id);
    if (!before) throw new Error("That note no longer exists.");
    const patch = change(before);
    const next = {
      title: patch.title?.trim().slice(0, MAX_TITLE) || before.title,
      content: patch.content ?? before.content,
    };
    check(next.content);
    const { data, error } = await sb
      .from("notes")
      .update({ ...next, version: before.version + 1 })
      .eq("id", id)
      .eq("version", before.version)
      .select("version")
      .maybeSingle();
    if (error) throw new Error(noteError(error.message));
    if (data) return { before, after: { id, ...next, version: data.version as number } };
  }
  throw new Error("The note kept changing while saving. Try again in a moment.");
}

export async function createNote(sb: Supabase, title: string, content: string): Promise<LoadedNote> {
  check(content);
  const { data, error } = await sb
    .from("notes")
    .insert({ title: title.trim().slice(0, MAX_TITLE) || "Untitled note", content })
    .select("id,title,content,version")
    .single();
  if (error) throw new Error(noteError(error.message));
  return data as LoadedNote;
}

/** A snapshot of a board (or the given items on it), ready to put in a note. */
export async function boardDiagram(sb: Supabase, boardId: string, only?: string[]): Promise<Diagram | null> {
  const board = await loadBoard(sb, boardId);
  if (!board) return null;
  const picked = pickItems(board.nodes, board.edges, only);
  const taskIds = [...new Set(picked.nodes.flatMap((n) => (n.taskId ? [n.taskId] : [])))];
  const titles = new Map<string, string>();
  if (taskIds.length) {
    const { data } = await sb.from("tasks").select("id,title").in("id", taskIds);
    for (const t of data ?? []) titles.set(t.id, t.title);
  }
  return makeDiagram({ title: board.title, board: board.id, partial: !!only?.length, ...picked }, titles);
}

// ── Undo for AI changes ──────────────────────────

/** What an AI change did to a note, kept in the activity log. `before` is null for a new note. */
export type NoteRecord = { before: { title: string; content: string } | null; after: { title: string; content: string } };

/** Needs migration 007; without it the change still happens, there's just no Undo button. */
export async function logNote(sb: Supabase, noteId: string, rec: NoteRecord): Promise<string | undefined> {
  const { data, error } = await sb
    .from("activity_log")
    .insert({
      actor: "ai",
      action: rec.before ? "update" : "create",
      entity: "note",
      entity_id: noteId,
      before: rec.before,
      after: rec.after,
    })
    .select("id")
    .single();
  return error ? undefined : (data.id as string);
}

/** Puts a diagram's picture back as it was, unless it was changed or removed since. */
export async function undoPicture(sb: Supabase, { note_id, before, after }: { note_id: string; before: Diagram; after: Diagram }) {
  const text = (d: Diagram | null) => d && diagramOutline(d);
  const note = await loadNote(sb, note_id);
  if (!note || text(findDiagram(note.content, after.id)) !== text(after)) return;
  await changeNote(sb, note_id, (n) => ({ content: replaceDiagram(n.content, after.id, before) }));
}

/** Puts a note back as it was, unless it has been edited since (that would lose the newer edits). */
export async function undoNote(sb: Supabase, noteId: string, rec: NoteRecord) {
  const note = await loadNote(sb, noteId);
  if (!note) {
    if (rec.before) throw new Error("That note was deleted.");
    return; // a new note that's already gone
  }
  const same = (n: { title: string; content: string }) =>
    n.content.trim() === rec.after.content.trim() && n.title === rec.after.title;
  const edited = "This note was edited after the change, so undoing it would lose those edits. Change it in the note instead.";
  if (!same(note)) throw new Error(edited);
  if (!rec.before) {
    const { data, error } = await sb.from("notes").delete().eq("id", noteId).eq("version", note.version).select("id");
    if (error) throw new Error(noteError(error.message));
    if (!data?.length) throw new Error(edited);
    return;
  }
  const before = rec.before;
  await changeNote(sb, noteId, (n) => {
    if (!same(n)) throw new Error(edited);
    return before;
  });
}
