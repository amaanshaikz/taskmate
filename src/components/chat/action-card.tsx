"use client";

import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleSlash,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ActionRow } from "@/lib/types";
import { Button } from "@/components/ui/button";

const ICONS: Record<string, React.ElementType> = {
  create_task: Plus,
  update_task: Pencil,
  complete_task: CheckCircle2,
  delete_task: Trash2,
  create_category: Tag,
};

export function ActionCard({
  action,
  busy,
  onDecide,
  onUndo,
  onOpen,
}: {
  action: ActionRow;
  busy: boolean;
  onDecide: (id: string, decision: "approve" | "reject") => void;
  onUndo: (action: ActionRow) => void;
  onOpen: (taskId: string) => void;
}) {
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

      {approved && (action.result?.task_id || action.activity_id) && (
        <div className="flex items-center justify-end gap-1 border-t border-border px-3 py-1.5">
          {action.result?.task_id && action.tool !== "delete_task" && (
            <Button variant="ghost" size="sm" onClick={() => onOpen(action.result!.task_id!)}>
              <ExternalLink /> Open
            </Button>
          )}
          {action.activity_id && (
            <Button variant="ghost" size="sm" onClick={() => onUndo(action)}>
              <Undo2 /> Undo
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
