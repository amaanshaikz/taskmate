"use client";

import Link from "next/link";
import { Check, CloudOff, Loader2, TriangleAlert } from "lucide-react";
import type { useAutosave } from "./use-autosave";

type Save = ReturnType<typeof useAutosave>;

/** "Saved", "Saving…", "Offline, will retry" next to a board's or note's title. */
export function SaveStatus({ save }: { save: Save }) {
  const s = save.state;
  const status =
    s.kind === "saving" || (save.dirty && s.kind === "idle")
      ? { icon: <Loader2 className="size-3.5 animate-spin" />, text: "Saving…" }
      : s.kind === "offline"
        ? { icon: <CloudOff className="size-3.5" />, text: "Offline, will retry" }
        : s.kind === "conflict" || s.kind === "error"
          ? { icon: <TriangleAlert className="size-3.5 text-danger" />, text: "Not saved" }
          : { icon: <Check className="size-3.5" />, text: "Saved" };
  return (
    <span className="flex items-center gap-1 text-[12px] whitespace-nowrap text-subtle-foreground" aria-live="polite">
      {status.icon}
      <span className="max-sm:hidden">{status.text}</span>
    </span>
  );
}

/** Shown when a save was refused: choose a version, or try again. */
export function SaveProblem({ save, noun, listHref, listLabel }: { save: Save; noun: string; listHref: string; listLabel: string }) {
  const s = save.state;
  if (s.kind !== "conflict" && s.kind !== "error") return null;
  const quiet = "rounded-lg bg-muted px-2.5 py-1 font-medium hover:bg-border";
  return (
    <div className="pointer-events-auto flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-[13.5px] shadow-card">
      <TriangleAlert className="size-4 shrink-0 text-danger" />
      {s.kind === "conflict" ? (
        <>
          <span className="min-w-0 flex-1">This {noun} was changed somewhere else.</span>
          <button type="button" onClick={save.loadLatest} className={quiet}>
            Load latest
          </button>
          <button
            type="button"
            onClick={save.keepMine}
            className="rounded-lg bg-accent px-2.5 py-1 font-medium text-accent-foreground hover:bg-accent-hover"
          >
            Keep mine
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1">{s.message}</span>
          {s.gone ? (
            <Link href={listHref} className={quiet}>
              {listLabel}
            </Link>
          ) : (
            <button type="button" onClick={save.retry} className={quiet}>
              Try again
            </button>
          )}
        </>
      )}
    </div>
  );
}
