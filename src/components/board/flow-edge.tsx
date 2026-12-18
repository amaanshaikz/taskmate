"use client";

import { memo, useLayoutEffect, useRef, useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { cn } from "@/lib/utils";
import type { BoardEdge } from "@/lib/board";
import { useBoard } from "./board-context";

/** Arrowheads, referenced by the arrows as url(#tm-arrow) and url(#tm-arrow-active). */
export function ArrowMarkers() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        {[
          ["tm-arrow", "var(--muted-foreground)"],
          ["tm-arrow-active", "var(--accent)"],
        ].map(([id, color]) => (
          <marker
            key={id}
            id={id}
            viewBox="0 0 12 12"
            refX="10"
            refY="6"
            markerWidth="12"
            markerHeight="12"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M1,1.5 L10.5,6 L1,10.5 z" style={{ fill: color, stroke: color, strokeLinejoin: "round" }} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

function LabelEditor({ id, initial }: { id: string; initial: string }) {
  const { commitLabel } = useBoard();
  const [draft, setDraft] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      value={draft}
      maxLength={200}
      placeholder="Label"
      size={Math.max(6, draft.length + 1)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commitLabel(id, draft)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
      className="bg-transparent text-center outline-none placeholder:text-subtle-foreground"
    />
  );
}

export const FlowEdge = memo(function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<BoardEdge>) {
  const { editingId, startEditing } = useBoard();
  const editing = editingId === id;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 14,
    offset: 24,
  });
  const label = data?.label?.trim();

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={selected ? "url(#tm-arrow-active)" : "url(#tm-arrow)"}
        interactionWidth={20}
        style={{
          stroke: selected ? "var(--accent)" : "var(--muted-foreground)",
          strokeWidth: selected ? 2 : 1.6,
          strokeDasharray: data?.dashed ? "6 5" : undefined,
        }}
      />
      {(label || editing) && (
        <EdgeLabelRenderer>
          <div
            className={cn(
              "nodrag nopan absolute rounded-md border border-border bg-card px-2 py-0.5 text-[12.5px] text-foreground shadow-sm",
              selected && "border-accent",
            )}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: "all" }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              startEditing(id);
            }}
          >
            {editing ? <LabelEditor id={id} initial={label ?? ""} /> : label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const EDGE_TYPES = { flow: FlowEdge };
