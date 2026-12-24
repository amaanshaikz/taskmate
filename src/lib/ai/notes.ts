import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import type { ActionPreview } from "@/lib/types";
import {
  BOARD_TOKEN,
  applyEdits,
  diagramOutline,
  diffLines,
  foldDiagrams,
  readable,
  unfoldDiagrams,
  type Diagram,
  type DiffLine,
  type NoteEdits,
} from "@/lib/note";
import { boardDiagram, changeNote, createNote, findNote, type LoadedNote, type NoteRecord } from "@/lib/note-store";
import { findBoardId } from "./boards";

// The user's notes, for the AI. It reads and writes Markdown; diagrams are short
// tokens ({{diagram:id}}) it can move or remove but never damage, and {{board:title}}
// puts a snapshot of a Plan board into a note.

const MAX_READ = 40_000;
const MAX_DIFF_LINES = 160;
const MAX_LINE = 600;

/** A note as the AI reads it. */
export function outlineNote(note: Pick<LoadedNote, "title" | "content">) {
  const { text, diagrams } = foldDiagrams(note.content);
  let body = text.trim() || "(the note is empty)";
  if (body.length > MAX_READ) body = body.slice(0, MAX_READ) + "\n… (the rest of the note is cut off; don't rewrite the whole note)";
  let out = `Title: ${note.title}\n\n${body}`;
  if (diagrams.size) {
    const list = [...diagrams].map(([id, d]) => `{{diagram:${id}}} is:\n${diagramOutline(d)}`).join("\n\n");
    out += `\n\n--- Diagrams in this note (not part of its text) ---\n${list.slice(0, 15_000)}`;
  }
  return out;
}

export async function readNote(sb: Supabase, ref: string) {
  const note = await findNote(sb, ref);
  return note ? { id: note.id, title: note.title, text: outlineNote(note) } : null;
}

/** Swaps each {{board:…}} for a snapshot of that board, added to `diagrams`. */
async function placeBoards(sb: Supabase, text: string, diagrams: Map<string, Diagram>) {
  const refs = [...new Set([...text.matchAll(BOARD_TOKEN)].map((m) => m[1].trim()))];
  const tokens = new Map<string, string>();
  for (const ref of refs) {
    const found = await findBoardId(sb, ref);
    const diagram = found ? await boardDiagram(sb, found.id) : null;
    if (!diagram) throw new Error(`No board matching "${ref}". Use list_boards to see them.`);
    if (!diagram.nodes.length) throw new Error(`The board "${diagram.title}" is empty, so there's nothing to put in the note.`);
    diagrams.set(diagram.id, diagram);
    tokens.set(ref, `{{diagram:${diagram.id}}}`);
  }
  return text.replace(BOARD_TOKEN, (_, ref: string) => `\n\n${tokens.get(ref.trim())}\n\n`).replace(/\n{3,}/g, "\n\n");
}

/** Refuses diagram tokens the AI made up (unless the user really typed that text). */
function checkTokens(text: string, known: Map<string, Diagram>, original = "") {
  for (const m of text.matchAll(/\{\{diagram:([^{}]*)\}\}/g)) {
    if (!known.has(m[1]) && !original.includes(m[0])) {
      throw new Error(`There's no diagram "${m[1]}" in this note. To add a board, write {{board:<title or id>}}.`);
    }
  }
}

export type EditNoteInput = NoteEdits & { note: string };

/** The note after the edits, both for showing (text) and for saving (content). */
async function build(sb: Supabase, note: LoadedNote, change: NoteEdits) {
  const { text, diagrams } = foldDiagrams(note.content);
  if (change.content !== undefined && text.length > MAX_READ) {
    throw new Error("This note is too long to rewrite in one go. Use edits for the parts to change.");
  }
  const known = new Map(diagrams);
  const next = await placeBoards(sb, applyEdits(text, change), known);
  checkTokens(next, known, text);
  return {
    before: readable(text, known),
    after: readable(next, known),
    content: unfoldDiagrams(next, known),
  };
}

export function clipDiff(diff: DiffLine[]): DiffLine[] {
  const out = diff
    .slice(0, MAX_DIFF_LINES)
    .map((l) => (l.text.length > MAX_LINE ? { ...l, text: l.text.slice(0, MAX_LINE) + "…" } : l));
  const more = diff.length - out.length;
  if (more > 0) out.push({ type: "gap", text: `${more} more ${more === 1 ? "line" : "lines"} not shown` });
  return out;
}

async function mustFind(sb: Supabase, ref: string) {
  const note = await findNote(sb, ref);
  if (!note) throw new Error(`No note matching "${ref}". Use list_notes to see them.`);
  return note;
}

export async function previewCreateNote(sb: Supabase, input: { title: string; content: string }): Promise<ActionPreview> {
  const known = new Map<string, Diagram>();
  const text = await placeBoards(sb, input.content, known);
  checkTokens(text, known);
  return { verb: "New note", title: input.title.trim(), lines: [], diff: clipDiff(diffLines("", readable(text, known).trim())) };
}

export async function previewEditNote(sb: Supabase, input: EditNoteInput): Promise<ActionPreview> {
  const note = await mustFind(sb, input.note);
  const { before, after } = await build(sb, note, input);
  const title = input.title?.trim();
  const renamed = !!title && title !== note.title;
  const diff = diffLines(before, after);
  if (!renamed && !diff.length) throw new Error("That wouldn't change anything in the note.");
  return {
    verb: input.content !== undefined ? "Rewrite note" : "Edit note",
    title: note.title,
    lines: renamed ? [{ label: "Title", from: note.title, to: title }] : [],
    diff: clipDiff(diff),
    note: { id: note.id, version: note.version },
  };
}

type Done = { id: string; title: string; record: NoteRecord };

export async function runCreateNote(sb: Supabase, input: { title: string; content: string }): Promise<Done> {
  const known = new Map<string, Diagram>();
  const text = await placeBoards(sb, input.content, known);
  checkTokens(text, known);
  const note = await createNote(sb, input.title, unfoldDiagrams(text, known));
  return { id: note.id, title: note.title, record: { before: null, after: { title: note.title, content: note.content } } };
}

/**
 * Applies approved edits to the note as it is now. Exact edits still fit if other
 * parts changed meanwhile; a full rewrite would wipe those changes, so it's refused.
 */
export async function runEditNote(sb: Supabase, input: EditNoteInput, preview?: ActionPreview | null): Promise<Done> {
  for (let attempt = 0; ; attempt++) {
    // The note on the card, even if another one has taken its title since.
    const note = await mustFind(sb, preview?.note?.id ?? input.note);
    if (input.content !== undefined && preview?.note && preview.note.version !== note.version) {
      throw new Error("The note was changed after this rewrite was proposed, so it wasn't applied. Read it again first.");
    }
    const built = await build(sb, note, input);
    let moved = false;
    const saved = await changeNote(sb, note.id, (n) => {
      if (n.version !== note.version) {
        moved = true;
        throw new Error("The note kept changing while saving. Try again in a moment.");
      }
      return { title: input.title, content: built.content };
    }).catch((e: Error) => {
      if (moved && attempt < 3) return null;
      throw e;
    });
    if (!saved) continue;
    const pick = (n: LoadedNote) => ({ title: n.title, content: n.content });
    return { id: note.id, title: saved.after.title, record: { before: pick(saved.before), after: pick(saved.after) } };
  }
}
