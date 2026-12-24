"use client";

import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleSlash,
  ExternalLink,
  FilePlus2,
  FilePen,
  Loader2,
  Pencil,
  Plus,
  Shapes,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTransition } from "react";
import { cn } from "@/lib/utils";
import type { ActionRow, DrawingPreview } from "@/lib/types";
import { BOARD_COLORS, type BoardColor } from "@/lib/board";
import { Button } from "@/components/ui/button";

const ICONS: Record<string, React.ElementType> = {
  create_task: Plus,
  update_task: Pencil,
  complete_task: CheckCircle2,
  delete_task: Trash2,
  create_category: Tag,
  draw_on_board: Shapes,
  edit_board: Shapes,
  create_note: FilePlus2,
  edit_note: FilePen,
};

export function ActionCard({
  action,
  busy,
  onDecide,
  onUndo,
  onOpen,
  openId,
}: {
  action: ActionRow;
  busy: boolean;
  onDecide: (id: string, decision: "approve" | "reject") => void;
  onUndo: (action: ActionRow) => Promise<void>;
  onOpen: (taskId: string) => void;
  /** The note or board already on screen beside the chat, so there's no need to link to it. */
  openId?: string;
}) {
  const [undoing, startUndo] = useTransition();
  const p = action.preview;
  const Icon = ICONS[action.tool] ?? Pencil;
  const danger = p?.danger;
  const pending = action.status === "pending";
  const approved = action.status === "approved";
  const rejected = action.status === "rejected";
  const failed = action.status === "failed";
  const undone = action.status === "undone";

  if (!p) {
    // A write the AI got wrong before it could be shown (e.g. unknown task id).
    return (
      <div className="flex items-start gap-2 rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-muted-foreground">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>Couldn&apos;t prepare this change: {action.result?.message}</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "animate-in overflow-hidden rounded-2xl border bg-card shadow-card transition-opacity",
        pending ? (danger ? "border-danger/40" : "border-accent/40") : "border-border",
        (rejected || undone) && "opacity-60",
      )}
    >
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <div
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-xl",
            danger ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent",
          )}
        >
          <Icon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-[11.5px] font-semibold tracking-wide text-muted-foreground uppercase">{p.verb}</p>
            <StatusPill status={action.status} />
          </div>
          <p className={cn("mt-0.5 text-[15px] leading-snug font-medium", (rejected || undone) && "line-through")}>
            {p.title}
          </p>

          {p.lines.length > 0 && (
            <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              {p.lines.map((l, i) => (
                <div key={i} className="contents">
                  <dt className="text-subtle-foreground">{l.label}</dt>
                  <dd className="min-w-0 text-foreground">
                    {l.from != null ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="text-subtle-foreground line-through">{l.from}</span>
                        <ArrowRight className="size-3.5 text-subtle-foreground" />
                        <span>{l.to}</span>
                      </span>
                    ) : (
                      <span className="break-words whitespace-pre-wrap">{l.to}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {p.drawing && <DrawingThumb drawing={p.drawing} />}
          {!p.drawing && p.diff && p.diff.length > 0 && <NoteDiff diff={p.diff} fresh={action.tool === "create_note"} />}

          {failed && action.result?.message && (
            <p className="mt-2.5 rounded-lg bg-danger-soft px-2.5 py-1.5 text-[12.5px] text-danger">{action.result.message}</p>
          )}
        </div>
      </div>

      {pending && (
        <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/40 px-3 py-2.5">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onDecide(action.id, "reject")}>
            <X /> Reject
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            size="sm"
            disabled={busy}
            onClick={() => onDecide(action.id, "approve")}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Check />}
            {danger ? "Delete" : "Approve"}
          </Button>
        </div>
      )}

      {approved && (action.result?.task_id || action.result?.board_id || action.result?.note_id || action.activity_id) && (
        <div className="flex items-center justify-end gap-1 border-t border-border px-3 py-1.5">
          {action.result?.board_id && action.result.board_id !== openId && (
            <Link
              href={`/plan/${action.result.board_id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted [&_svg]:size-4"
            >
              <ExternalLink /> Open board
            </Link>
          )}
          {action.result?.note_id && action.result.note_id !== openId && (
            <Link
              href={`/notes/${action.result.note_id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted [&_svg]:size-4"
            >
              <ExternalLink /> Open note
            </Link>
          )}
          {action.result?.task_id && action.tool !== "delete_task" && (
            <Button variant="ghost" size="sm" onClick={() => onOpen(action.result!.task_id!)}>
              <ExternalLink /> Open
            </Button>
          )}
          {action.activity_id && (
            <Button variant="ghost" size="sm" disabled={undoing} onClick={() => startUndo(() => onUndo(action))}>
              {undoing ? <Loader2 className="animate-spin" /> : <Undo2 />} Undo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: ActionRow["status"] }) {
  const map: Record<string, { label: string; cls: string; icon?: React.ElementType }> = {
    pending: { label: "Needs approval", cls: "bg-accent-soft text-accent-soft-foreground" },
    approved: { label: "Done", cls: "bg-success-soft text-success", icon: Check },
    rejected: { label: "Declined", cls: "bg-muted text-muted-foreground", icon: CircleSlash },
    failed: { label: "Failed", cls: "bg-danger-soft text-danger", icon: TriangleAlert },
    undone: { label: "Undone", cls: "bg-muted text-muted-foreground", icon: Undo2 },
  };
  const s = map[status];
  if (!s) return null;
  const Icon = s.icon;
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium", s.cls)}>
      {Icon && <Icon className="size-3" />}
      {s.label}
    </span>
  );
}

/** What a note loses (red) and gains (green). A new note is shown as plain text. */
function NoteDiff({ diff, fresh }: { diff: NonNullable<NonNullable<ActionRow["preview"]>["diff"]>; fresh: boolean }) {
  return (
    <div className="relative mt-3 max-h-80 overflow-y-auto rounded-xl border border-border bg-background py-1.5 text-[13px] leading-relaxed">
      {diff.map((l, i) =>
        l.type === "gap" ? (
          <p key={i} className="px-3 py-0.5 text-[12px] text-subtle-foreground">
            {l.text || "⋯"}
          </p>
        ) : (
          <p
            key={i}
            className={cn(
              "flex gap-2 px-3 py-0.5",
              !fresh && l.type === "add" && "bg-success-soft",
              !fresh && l.type === "del" && "bg-danger-soft",
              l.type === "same" && "text-subtle-foreground",
            )}
          >
            {!fresh && (
              <span className={cn("w-2 shrink-0 select-none", l.type === "add" && "text-success", l.type === "del" && "text-danger")}>
                {l.type === "add" ? "+" : l.type === "del" ? "−" : ""}
                <span className="sr-only">{l.type === "add" ? "Added: " : l.type === "del" ? "Removed: " : ""}</span>
              </span>
            )}
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{l.text}</span>
          </p>
        ),
      )}
    </div>
  );
}

/** The drawing the AI proposes, in miniature: shapes and arrows inside its frame. */
function DrawingThumb({ drawing }: { drawing: DrawingPreview }) {
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-dashed border-border-strong bg-background p-2">
      <svg
        viewBox={`0 0 ${drawing.w} ${drawing.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="max-h-48 w-full"
        role="img"
        aria-label="Preview of the drawing"
      >
        <defs>
          <marker id="tm-thumb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M0 0 L10 5 L0 10 z" fill="var(--subtle-foreground)" />
          </marker>
        </defs>
        {drawing.lines.map(([x1, y1, x2, y2], i) => (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="var(--subtle-foreground)"
            strokeWidth={3}
            markerEnd="url(#tm-thumb-arrow)"
          />
        ))}
        {drawing.boxes.map(([x, y, w, h, kind, color], i) => {
          const hex = color ? BOARD_COLORS[color as BoardColor]?.hex : kind === "sticky" ? BOARD_COLORS.yellow.hex : null;
          const fill = hex ?? "var(--muted)";
          const common = { fill, fillOpacity: hex ? 0.55 : 1, stroke: "var(--border-strong)", strokeWidth: 2 };
          if (kind === "diamond") {
            return <polygon key={i} points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`} {...common} />;
          }
          if (kind === "frame") {
            return <rect key={i} x={x} y={y} width={w} height={h} rx={16} fill="none" stroke="var(--border-strong)" strokeWidth={2} strokeDasharray="10 8" />;
          }
          if (kind === "circle") return <ellipse key={i} cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />;
          if (kind === "text") {
            return <rect key={i} x={x} y={y + h / 2 - 8} width={w * 0.8} height={16} rx={8} fill="var(--subtle-foreground)" fillOpacity={0.35} />;
          }
          return <rect key={i} x={x} y={y} width={w} height={h} rx={kind === "rounded" ? 28 : 8} {...common} />;
        })}
      </svg>
    </div>
  );
}
