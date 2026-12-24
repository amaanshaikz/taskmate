"use client";

import { useEffect, useState } from "react";
import { Dialog } from "radix-ui";
import { Loader2, Search, X } from "lucide-react";

export type PickerItem = { id: string; title: string; detail?: string };

/** A searchable list in a dialog: pick a note, or a board. */
export function PickerDialog({
  open,
  onOpenChange,
  title,
  placeholder,
  empty,
  load,
  onPick,
  top,
  busyId,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  placeholder: string;
  empty: string;
  load: () => Promise<PickerItem[]>;
  onPick: (id: string) => void;
  /** Shown above the list, e.g. "New note". */
  top?: React.ReactNode;
  busyId?: string | null;
  error?: string | null;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12dvh] left-1/2 z-50 flex max-h-[70dvh] w-[calc(100vw-24px)] max-w-md -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          <Body {...{ placeholder, empty, load, onPick, top, busyId, error }} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Mounted only while the dialog is open, so the list is fresh each time.
function Body({
  placeholder,
  empty,
  load,
  onPick,
  top,
  busyId,
  error,
}: Pick<Parameters<typeof PickerDialog>[0], "placeholder" | "empty" | "load" | "onPick" | "top" | "busyId" | "error">) {
  const [items, setItems] = useState<PickerItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    load().then(
      (list) => live && setItems(list),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per opening
  }, []);

  const q = query.trim().toLowerCase();
  const shown = (items ?? []).filter((i) => !q || i.title.toLowerCase().includes(q));

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3.5">
        <Search className="size-4 text-subtle-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && shown[0] && q && !busyId) onPick(shown[0].id);
          }}
          placeholder={placeholder}
          className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle-foreground focus-visible:outline-none"
        />
        <Dialog.Close className="flex size-8 items-center justify-center rounded-lg text-subtle-foreground hover:bg-muted" aria-label="Close">
          <X className="size-4" />
        </Dialog.Close>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {top}
        {error && <p className="px-3 py-2 text-[13.5px] text-danger">{error}</p>}
        {failed ? (
          <p className="px-3 py-8 text-center text-[14px] text-muted-foreground">Couldn&apos;t load the list. Close this and try again.</p>
        ) : !items ? (
          <Loader2 className="mx-auto my-8 size-5 animate-spin text-subtle-foreground" />
        ) : (
          !shown.length && <p className="px-3 py-8 text-center text-[14px] text-muted-foreground">{q ? "Nothing matches." : empty}</p>
        )}
        {shown.map((i) => (
          <button
            key={i.id}
            type="button"
            disabled={!!busyId}
            onClick={() => onPick(i.id)}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left hover:bg-muted disabled:opacity-60"
          >
            <span className="min-w-0 flex-1 truncate text-[14px]">{i.title}</span>
            {busyId === i.id ? (
              <Loader2 className="size-4 animate-spin text-subtle-foreground" />
            ) : (
              i.detail && <span className="shrink-0 text-[12px] text-subtle-foreground">{i.detail}</span>
            )}
          </button>
        ))}
      </div>
    </>
  );
}
