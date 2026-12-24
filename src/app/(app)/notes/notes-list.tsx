"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DropdownMenu } from "radix-ui";
import { Loader2, MoreHorizontal, NotebookPen, Pencil, Plus, Search, Shapes, Trash2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { MAX_TITLE, type NoteSummary } from "@/lib/note";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/tasks/task-list";
import { createNoteAction, deleteNoteAction, renameNoteAction } from "./actions";

export function NotesList({ notes, problem }: { notes: NoteSummary[]; problem: string | null }) {
  const router = useRouter();
  const [creating, startCreate] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  function create() {
    setError(null);
    startCreate(async () => {
      const res = await createNoteAction();
      if (res.ok) router.push(`/notes/${res.id}`);
      else setError(res.error);
    });
  }

  const q = query.trim().toLowerCase();
  const shown = notes.filter((n) => !q || n.title.toLowerCase().includes(q) || n.excerpt.toLowerCase().includes(q));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-2 py-6 md:px-8 md:py-10">
        <PageHeader
          title="Notes"
          subtitle="Drafts, docs and diagrams"
          action={
            <Button onClick={create} disabled={creating || !!problem}>
              {creating ? <Loader2 className="animate-spin" /> : <Plus />}
              New note
            </Button>
          }
        />
        {(problem || error) && (
          <p className="mx-3 mb-5 rounded-xl border border-border bg-card px-4 py-3 text-[14px] text-muted-foreground">{problem ?? error}</p>
        )}

        {notes.length > 5 && (
          <label className="mx-3 mb-3 flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3">
            <Search className="size-4 text-subtle-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes"
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-subtle-foreground"
            />
          </label>
        )}

        {!notes.length && !problem ? (
          <EmptyState icon={NotebookPen} title="No notes yet" body="Write a draft, paste something in, or add a diagram from a Plan board." />
        ) : (
          <div className="grid grid-cols-1 gap-3 px-1 @min-[540px]/page:grid-cols-2 @min-[740px]/page:grid-cols-3">
            {shown.map((n) => (
              <NoteCard key={n.id} note={n} />
            ))}
            {q && !shown.length && (
              <p className="col-span-full px-3 py-8 text-center text-[14px] text-muted-foreground">No notes match.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NoteCard({ note }: { note: NoteSummary }) {
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(note.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    start(async () => {
      const res = await action();
      if (!res.ok) setError(res.error ?? "Something went wrong");
    });
  }

  function saveTitle() {
    setRenaming(false);
    const next = title.trim();
    if (next && next !== note.title) run(() => renameNoteAction(note.id, next));
  }

  return (
    <div
      className={cn(
        "relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-shadow hover:shadow-card",
        pending && "opacity-60",
      )}
    >
      <Preview note={note} />
      <div className="flex items-center gap-2 border-t border-border px-3.5 py-3">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              value={title}
              maxLength={MAX_TITLE}
              aria-label="Note title"
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(false);
              }}
              className="relative z-10 w-full rounded-md bg-muted px-1.5 py-0.5 text-[14.5px] font-medium outline-none"
            />
          ) : (
            // The link covers the whole card, under the menu button.
            <Link
              href={`/notes/${note.id}`}
              title={note.title}
              className="block truncate text-[14.5px] font-medium after:absolute after:inset-0 after:rounded-2xl"
            >
              {note.title}
            </Link>
          )}
          <p className="mt-0.5 truncate text-[12.5px] text-subtle-foreground" suppressHydrationWarning>
            Edited {formatDistanceToNow(new Date(note.updated_at), { addSuffix: true })}
            {note.diagrams > 0 && ` · ${diagramsLabel(note.diagrams)}`}
          </p>
          {error && <p className="mt-1 text-[12.5px] text-danger">{error}</p>}
        </div>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              aria-label="Note options"
              className="relative z-10 flex size-8 items-center justify-center rounded-lg text-subtle-foreground hover:bg-muted hover:text-foreground"
            >
              <MoreHorizontal className="size-4" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-36 rounded-xl border border-border bg-card p-1 shadow-card">
              <DropdownMenu.Item
                onSelect={() => {
                  setTitle(note.title);
                  setRenaming(true);
                }}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] outline-none data-highlighted:bg-muted"
              >
                <Pencil className="size-4" /> Rename
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={() => {
                  if (confirm(`Delete "${note.title}"? This can't be undone.`)) run(() => deleteNoteAction(note.id));
                }}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-danger outline-none data-highlighted:bg-danger-soft"
              >
                <Trash2 className="size-4" /> Delete note
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}

const diagramsLabel = (n: number) => `${n} ${n === 1 ? "diagram" : "diagrams"}`;

/** The top of the note, like a small page. */
function Preview({ note }: { note: NoteSummary }) {
  if (!note.excerpt) {
    return (
      <div className="flex h-36 items-center justify-center gap-1.5 bg-background text-[13px] text-subtle-foreground">
        {note.diagrams > 0 && <Shapes className="size-4" />}
        {note.diagrams > 0 ? diagramsLabel(note.diagrams) : "Empty note"}
      </div>
    );
  }
  return (
    <div className="h-36 bg-background px-4 pt-3.5">
      <p className="line-clamp-6 text-[12.5px] leading-[1.6] break-words whitespace-pre-line text-muted-foreground">{note.excerpt}</p>
    </div>
  );
}
