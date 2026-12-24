import "server-only";
import type { Supabase } from "@/lib/supabase/server";
import type { ActionPreview } from "@/lib/types";
import { editItems, recordEdit, type BoardEdit } from "@/lib/board-edit";
import { changeBoard, loadBoard, type EditBoardRecord, type LoadedBoard } from "@/lib/board-store";
import type { StoredEdge, StoredNode } from "@/lib/board";
import { diagramOutline, findDiagram, foldDiagrams, makeDiagram, pickItems, replaceDiagram, type Diagram } from "@/lib/note";
import { changeNote, findNote, loadNote, type LoadedNote } from "@/lib/note-store";
import { findBoardId } from "./boards";
import { drawingPreview } from "./draw";
import { clipDiff } from "./notes";

// Changing what's on a board. From a note, the same change goes to the board its diagram
// came from and to the picture in the note; if that board is gone, just to the picture.

export type EditBoardInput = BoardEdit & { board?: string; note?: string; diagram?: string };

type Items = { nodes: StoredNode[]; edges: StoredEdge[] };
type Target = {
  board: LoadedBoard | null;
  picture: { note: LoadedNote; diagram: Diagram } | null;
};

/**
 * What to change. Once shown on a card, it's exactly what the card showed.
 * @param openNote the note on the user's screen: if it shows the board, its picture changes too
 */
async function findTarget(sb: Supabase, input: EditBoardInput, shown?: ActionPreview | null, openNote?: string): Promise<Target> {
  const diagramId = shown ? shown.note?.diagram : input.diagram?.replace(/^\{\{diagram:|\}\}$/g, "").trim();
  if (diagramId) {
    const ref = shown?.note?.id ?? input.note ?? openNote;
    if (!ref) throw new Error("To change a diagram, give the note it's in as well.");
    const note = await findNote(sb, ref);
    if (!note) throw new Error(`No note matching "${ref}". Use list_notes to see them.`);
    const diagram = findDiagram(note.content, diagramId);
    if (!diagram) throw new Error(`There's no diagram "${diagramId}" in the note "${note.title}". Use read_note to see its diagrams.`);
    return { board: diagram.board ? await loadBoard(sb, diagram.board) : null, picture: { note, diagram } };
  }
  if (shown?.board) return { board: await loadBoard(sb, shown.board.id), picture: null };
  if (!input.board) throw new Error("Say which board to change (or, for a diagram in a note, the note and the diagram).");
  const [found, note] = await Promise.all([findBoardId(sb, input.board), openNote ? loadNote(sb, openNote) : null]);
  const board = found && (await loadBoard(sb, found.id));
  if (!board) throw new Error(`No board matching "${input.board}". Use list_boards to see them.`);
  const diagram = note && [...foldDiagrams(note.content).diagrams.values()].find((d) => d.board === board.id);
  return { board, picture: diagram ? { note, diagram } : null };
}

/** Titles of the task cards involved, checking that any being added exist. */
async function taskTitles(sb: Supabase, items: Items, input: EditBoardInput) {
  const adding = (input.add ?? []).flatMap((a) => (a.kind === "task" && a.task_id ? [a.task_id] : []));
  const ids = [...new Set([...items.nodes.flatMap((n) => (n.taskId ? [n.taskId] : [])), ...adding])];
  const titles = new Map<string, string>();
  if (!ids.length) return titles;
  const { data, error } = await sb.from("tasks").select("id,title").in("id", ids);
  if (error) throw new Error(error.message);
  for (const t of data ?? []) titles.set(t.id, t.title);
  const missing = adding.find((id) => !titles.has(id));
  if (missing) throw new Error(`No task with id ${missing}. Use list_tasks to find the right id.`);
  return titles;
}

/** The note's picture after the change: the board's own items again, or the edited picture. */
function redraw(d: Diagram, before: Items, after: Items, titles: Map<string, string>): Diagram {
  const had = new Set(before.nodes.map((n) => n.id));
  const shown = d.partial ? after.nodes.filter((n) => !had.has(n.id) || d.nodes.some((x) => x.id === n.id)).map((n) => n.id) : undefined;
  const picked = shown?.length === 0 ? { nodes: [], edges: [] } : pickItems(after.nodes, after.edges, shown);
  return { ...makeDiagram({ title: d.title, board: d.board, partial: d.partial, ...picked }, titles), id: d.id };
}

export async function previewEditBoard(sb: Supabase, input: EditBoardInput, openNote?: string): Promise<ActionPreview> {
  const { board, picture } = await findTarget(sb, input, null, openNote);
  const items: Items = board ?? picture!.diagram;
  const titles = await taskTitles(sb, items, input);
  const { diff, ...result } = editItems(items, input, titles);
  const title = input.title?.trim();
  const renamed = !!title && !!board && title !== board.title;
  if (!diff.length && !renamed) throw new Error("That wouldn't change anything on the board.");

  const lines: ActionPreview["lines"] = [];
  if (renamed) lines.push({ label: "Name", from: board.title, to: title });
  if (picture) {
    // The picture may be older than the board, so redrawing it can bring in more than this change.
    const stale = !!board && diagramOutline(redraw(picture.diagram, board, board, titles)) !== diagramOutline(picture.diagram);
    const name = `“${picture.note.title}”`;
    lines.push(
      board
        ? { label: "Also updates", to: `the picture in ${name}${stale ? ", along with the board's other changes since it was added" : ""}` }
        : { label: "Changes", to: `only the picture in ${name}, because its board was deleted` },
    );
  }
  const deletes = !!input.delete?.length;
  const onlyDeletes = deletes && !input.add?.length && !input.update?.length && !input.connect?.length && !renamed;
  return {
    verb: onlyDeletes ? "Delete from board" : "Edit board",
    title: board?.title ?? picture!.diagram.title,
    lines,
    diff: clipDiff(diff),
    ...(diff.length && result.nodes.length ? { drawing: drawingPreview(result.nodes, result.edges) } : {}),
    ...(onlyDeletes ? { danger: true } : {}),
    ...(board ? { board: { id: board.id } } : {}),
    ...(picture ? { note: { id: picture.note.id, version: picture.note.version, diagram: picture.diagram.id } } : {}),
  };
}

const asText = (diff: ActionPreview["diff"]) => JSON.stringify((diff ?? []).map((l) => [l.type, l.text]));

/** Applies an approved change to the board as it is now, if it still means the same thing. */
export async function runEditBoard(sb: Supabase, input: EditBoardInput, preview?: ActionPreview | null) {
  const { board, picture } = await findTarget(sb, input, preview);
  if (preview?.board && !board) throw new Error("That board was deleted.");
  const titles = await taskTitles(sb, board ?? picture!.diagram, input);
  let built!: ReturnType<typeof editItems>;
  const apply = (items: Items) => {
    built = editItems(items, input, titles);
    if (preview && asText(clipDiff(built.diff)) !== asText(preview.diff)) {
      throw new Error("The board changed after this was proposed, so nothing was applied. It has to be read again first.");
    }
    return { nodes: built.nodes, edges: built.edges };
  };

  const record: EditBoardRecord = { board_id: board?.id ?? null };
  let title = picture?.diagram.title ?? "";
  let before: Items = picture?.diagram ?? { nodes: [], edges: [] };
  let after: Items;
  if (board) {
    let oldTitle = board.title;
    const saved = await changeBoard(sb, board.id, (b) => {
      before = b;
      oldTitle = b.title;
      return { ...apply(b), title: input.title?.trim() };
    }, board);
    after = saved;
    title = saved.title;
    record.edit = recordEdit(before, after);
    if (saved.title !== oldTitle) record.title = { before: oldTitle, after: saved.title };
  } else {
    after = apply(before);
  }

  let problem = "";
  if (picture) {
    const next = redraw(picture.diagram, before, after, titles);
    let old = picture.diagram;
    try {
      await changeNote(sb, picture.note.id, (n) => {
        const current = findDiagram(n.content, picture.diagram.id);
        if (!current) throw new Error("The diagram was removed from the note.");
        old = current;
        return { content: replaceDiagram(n.content, picture.diagram.id, next) };
      });
      record.picture = { note_id: picture.note.id, before: old, after: next };
    } catch (e) {
      if (!board) throw e;
      problem = ` The board was changed, but not its picture in the note: ${(e as Error).message}`; // the board's change stands, and can be undone
    }
  }

  const ids = [...built.keys].map(([key, id]) => `${key} = #${id}`).join(", ");
  return { boardId: board?.id, noteId: picture?.note.id, title, record, ids, problem };
}
