"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DropdownMenu } from "radix-ui";
import { Loader2, MoreHorizontal, Pencil, Plus, Shapes, Trash2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { BOARD_COLORS, type BoardSummary } from "@/lib/board";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/tasks/task-list";
import { createBoardAction, deleteBoardAction, renameBoardAction } from "./actions";

export function BoardsList({ boards, setupNeeded }: { boards: BoardSummary[]; setupNeeded: boolean }) {
  const router = useRouter();
  const [creating, startCreate] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function create() {
    setError(null);
    startCreate(async () => {
      const res = await createBoardAction();
      if (res.ok) router.push(`/plan/${res.id}`);
      else setError(res.error);
    });
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-2 py-6 md:px-8 md:py-10">
        <PageHeader
          title="Plan"
          subtitle="Boards for sticky notes, boxes and flows"
          action={
            <Button onClick={create} disabled={creating || setupNeeded} size="md">
              {creating ? <Loader2 className="animate-spin" /> : <Plus />}
              New board
            </Button>
          }
        />

        {setupNeeded && (
          <p className="mx-3 mb-5 rounded-xl border border-border bg-card px-4 py-3 text-[14px] text-muted-foreground">
            Boards aren&apos;t set up yet. Run <code className="font-mono text-[13px]">supabase/migrations/005_boards.sql</code>{" "}
            in the Supabase SQL editor, then reload this page.
          </p>
        )}
        {error && <p className="mx-3 mb-5 text-[14px] text-danger">{error}</p>}

        {boards.length === 0 && !setupNeeded ? (
          <EmptyState
            icon={Shapes}
            title="No boards yet"
            body="Make a board to lay out a plan with sticky notes, boxes and arrows."
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 px-1 @min-[540px]/page:grid-cols-2 @min-[740px]/page:grid-cols-3">
            {boards.map((b) => (
              <BoardCard key={b.id} board={b} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function BoardCard({ board }: { board: BoardSummary }) {
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(board.title);
  const [pending, start] = useTransition();

  function saveTitle() {
    setRenaming(false);
    const next = title.trim();
    if (!next || next === board.title) return setTitle(board.title);
    start(async () => {
      const res = await renameBoardAction(board.id, next);
      if (!res.ok) setTitle(board.title);
    });
  }

  function remove() {
    if (!confirm(`Delete "${board.title}"? This can't be undone.`)) return;
    start(async () => {
      await deleteBoardAction(board.id);
    });
  }

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-shadow hover:shadow-card",
        pending && "opacity-60",
      )}
    >
      <Link href={`/plan/${board.id}`} className="block" aria-label={`Open ${board.title}`}>
        <Thumbnail preview={board.preview} />
      </Link>
      <div className="flex items-center gap-2 border-t border-border px-3.5 py-3">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveTitle();
                if (e.key === "Escape") {
                  setTitle(board.title);
                  setRenaming(false);
                }
              }}
              className="w-full rounded-md bg-muted px-1.5 py-0.5 text-[14.5px] font-medium outline-none"
            />
          ) : (
            <Link href={`/plan/${board.id}`} className="block truncate text-[14.5px] font-medium">
              {title}
            </Link>
          )}
          <p className="mt-0.5 truncate text-[12.5px] text-subtle-foreground" suppressHydrationWarning>
            Edited {formatDistanceToNow(new Date(board.updated_at), { addSuffix: true })} · {board.count}{" "}
            {board.count === 1 ? "item" : "items"}
          </p>
        </div>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              aria-label="Board options"
              className="flex size-8 items-center justify-center rounded-lg text-subtle-foreground hover:bg-muted hover:text-foreground"
            >
              <MoreHorizontal className="size-4" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={4}
              className="z-50 min-w-36 rounded-xl border border-border bg-card p-1 shadow-card"
            >
              <DropdownMenu.Item
                onSelect={() => setRenaming(true)}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] outline-none data-highlighted:bg-muted"
              >
                <Pencil className="size-4" /> Rename
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={remove}
                className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] text-danger outline-none data-highlighted:bg-danger-soft"
              >
                <Trash2 className="size-4" /> Delete board
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}

/** A tiny drawing of the board's items. */
function Thumbnail({ preview }: { preview: BoardSummary["preview"] }) {
  if (!preview.length) {
    return (
      <div className="flex h-36 items-center justify-center bg-background text-[13px] text-subtle-foreground">
        Empty board
      </div>
    );
  }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y, w, h] of preview) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  const pad = 40;
  const vb = `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
  return (
    <svg viewBox={vb} preserveAspectRatio="xMidYMid meet" className="h-36 w-full bg-background" aria-hidden>
      {preview.map(([x, y, w, h, kind, color], i) => {
        const hex = color ? BOARD_COLORS[color]?.hex : null;
        const fill = hex ?? "var(--border-strong)";
        const opacity = kind === "frame" ? 0.12 : kind === "sticky" ? 0.55 : 0.35;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={w}
            height={h}
            rx={kind === "shape" ? 8 : 4}
            fill={kind === "text" ? "var(--subtle-foreground)" : fill}
            fillOpacity={kind === "text" ? 0.25 : opacity}
            stroke={kind === "frame" ? "var(--border-strong)" : "none"}
            strokeDasharray={kind === "frame" ? "12 8" : undefined}
            strokeWidth={kind === "frame" ? 4 : 0}
          />
        );
      })}
    </svg>
  );
}
