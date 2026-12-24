"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { addBoardToNoteAction } from "@/app/(app)/notes/actions";
import { PickerDialog } from "./picker-dialog";

async function loadNotes() {
  const { data, error } = await createClient()
    .from("notes")
    .select("id,title,updated_at")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((n) => ({
    id: n.id as string,
    title: n.title as string,
    detail: formatDistanceToNow(new Date(n.updated_at), { addSuffix: true }),
  }));
}

/** On a board: puts the whole board, or the selected items, in a note as a diagram, then opens the note. */
export function AddToNote({
  open,
  onOpenChange,
  boardId,
  items,
  beforeAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boardId: string;
  /** Empty = the whole board. */
  items: string[];
  /** Saves the board first, since the diagram is made from the saved copy. */
  beforeAdd: () => Promise<void>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add(noteId?: string) {
    setBusy(noteId ?? "new");
    setError(null);
    try {
      await beforeAdd();
      const res = await addBoardToNoteAction({ boardId, items: items.length ? items : undefined, noteId });
      if (res.ok) {
        onOpenChange(false);
        router.push(`/notes/${res.id}`);
      } else setError(res.error);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <PickerDialog
      open={open}
      onOpenChange={(o) => {
        setError(null);
        onOpenChange(o);
      }}
      title="Add to a note"
      placeholder="Add to which note?"
      empty="No notes yet."
      load={loadNotes}
      onPick={(id) => void add(id)}
      busyId={busy}
      error={error}
      top={
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void add()}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[14px] font-medium hover:bg-muted disabled:opacity-60"
        >
          {busy === "new" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} New note
        </button>
      }
    />
  );
}
