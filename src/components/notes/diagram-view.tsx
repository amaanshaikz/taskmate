"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Position, getSmoothStepPath } from "@xyflow/react";
import { SquareCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { colorStyle, type Side, type StoredNode } from "@/lib/board";
import { sidesFor } from "@/lib/board-layout";
import { diagramRects, type Diagram } from "@/lib/note";

// A still picture of board items, drawn the way the board draws them.

const POSITION: Record<Side, Position> = { t: Position.Top, r: Position.Right, b: Position.Bottom, l: Position.Left };
type Rect = { x: number; y: number; w: number; h: number };
const at = (r: Rect, side: Side) => ({
  x: side === "l" ? r.x : side === "r" ? r.x + r.w : r.x + r.w / 2,
  y: side === "t" ? r.y : side === "b" ? r.y + r.h : r.y + r.h / 2,
});

export function DiagramView({ diagram }: { diagram: Diagram }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { rects, frames, items, arrows, view } = useMemo(() => {
    const rects = diagramRects(diagram.nodes);
    const arrows = diagram.edges.flatMap((e) => {
      const a = rects.get(e.from);
      const b = rects.get(e.to);
      if (!a || !b) return [];
      const auto = sidesFor(a, b);
      const from = e.fromSide ?? auto.fromSide;
      const to = e.toSide ?? auto.toSide;
      const s = at(a, from);
      const t = at(b, to);
      const [path, labelX, labelY] = getSmoothStepPath({
        sourceX: s.x,
        sourceY: s.y,
        sourcePosition: POSITION[from],
        targetX: t.x,
        targetY: t.y,
        targetPosition: POSITION[to],
        borderRadius: 14,
        offset: 24,
      });
      return [{ id: e.id, path, labelX, labelY, label: e.label, dashed: e.dashed }];
    });
    const all = [...rects.values()];
    const pad = 32; // room for arrows that loop around the outside
    const top = diagram.nodes.some((n) => n.kind === "frame") ? 48 : pad; // and for frame titles
    const x = Math.min(...all.map((r) => r.x)) - pad;
    const y = Math.min(...all.map((r) => r.y)) - top;
    const view = {
      x,
      y,
      w: Math.max(...all.map((r) => r.x + r.w)) + pad - x,
      h: Math.max(...all.map((r) => r.y + r.h)) + pad - y,
    };
    return {
      rects,
      arrows,
      view,
      frames: diagram.nodes.filter((n) => n.kind === "frame"),
      items: diagram.nodes.filter((n) => n.kind !== "frame"),
    };
  }, [diagram]);

  const scale = width ? Math.min(1, width / view.w) : 0;

  return (
    <div ref={box} className="w-full overflow-hidden" style={{ height: scale ? view.h * scale : 160 }}>
      <div
        className="relative mx-auto origin-top-left"
        style={{
          width: view.w,
          height: view.h,
          transform: `scale(${scale})`,
          marginLeft: Math.max(0, (width - view.w * scale) / 2),
          visibility: scale ? undefined : "hidden",
        }}
      >
        {frames.map((n) => (
          <Item key={n.id} node={n} rect={rects.get(n.id)!} view={view} />
        ))}
        <svg className="absolute inset-0 overflow-visible" width={view.w} height={view.h} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} aria-hidden>
          <defs>
            <marker id="tm-note-arrow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M1,1.5 L10.5,6 L1,10.5 z" fill="var(--muted-foreground)" />
            </marker>
          </defs>
          {arrows.map((a) => (
            <path
              key={a.id}
              d={a.path}
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth={1.6}
              strokeDasharray={a.dashed ? "6 5" : undefined}
              markerEnd="url(#tm-note-arrow)"
            />
          ))}
        </svg>
        {items.map((n) => (
          <Item key={n.id} node={n} rect={rects.get(n.id)!} view={view} />
        ))}
        {arrows.map(
          (a) =>
            a.label && (
              <div
                key={a.id}
                className="absolute rounded-md border border-border bg-card px-2 py-0.5 text-[12.5px] whitespace-nowrap text-foreground"
                style={{ left: a.labelX - view.x, top: a.labelY - view.y, transform: "translate(-50%, -50%)" }}
              >
                {a.label}
              </div>
            ),
        )}
      </div>
    </div>
  );
}

function Item({ node, rect, view }: { node: StoredNode; rect: Rect; view: Rect }) {
  const place = { left: rect.x - view.x, top: rect.y - view.y, width: rect.w, height: rect.h };
  const style = colorStyle(node.color ?? (node.kind === "sticky" ? "yellow" : undefined), node.kind);
  const text = <span className="max-h-full overflow-hidden break-words whitespace-pre-wrap">{node.text}</span>;

  if (node.kind === "frame") {
    return (
      <div className="absolute rounded-2xl border-[1.5px] border-dashed" style={{ ...place, ...style }}>
        <div className="absolute -top-8 left-0 max-w-full truncate px-2 py-1 text-[13px] font-medium text-muted-foreground">
          {node.text || "Frame"}
        </div>
      </div>
    );
  }
  if (node.kind === "text") {
    return (
      <div
        className={cn(
          "absolute px-1.5 py-1 leading-snug break-words whitespace-pre-wrap text-foreground",
          { sm: "text-[14px]", md: "text-[18px]", lg: "text-[28px] leading-tight font-semibold tracking-tight" }[node.size ?? "md"],
        )}
        style={{ ...place, height: "auto" }}
      >
        {node.text}
      </div>
    );
  }
  if (node.kind === "task") {
    return (
      <div className="absolute flex items-start gap-2 rounded-xl border border-border bg-card px-3.5 py-3 text-[14px] leading-snug font-medium" style={place}>
        <SquareCheck className="mt-0.5 size-4 shrink-0 text-subtle-foreground" />
        <span className="line-clamp-2 break-words">{node.text}</span>
      </div>
    );
  }
  if (node.kind === "sticky") {
    return (
      <div className="absolute flex overflow-hidden rounded-md border p-3.5 text-[15px] leading-snug text-foreground" style={{ ...place, ...style }}>
        {text}
      </div>
    );
  }
  if (node.shape === "diamond") {
    return (
      <div className="absolute" style={place}>
        <svg className="absolute inset-0" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <polygon points="50,1 99,50 50,99 1,50" vectorEffect="non-scaling-stroke" style={{ fill: style.background, stroke: style.borderColor, strokeWidth: 1.5 }} />
        </svg>
        <div className="absolute inset-[22%] flex items-center justify-center text-center text-[14px] leading-snug text-foreground">{text}</div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "absolute flex items-center justify-center overflow-hidden border-[1.5px] px-3 py-2 text-center text-[14px] leading-snug text-foreground",
        node.shape === "circle" ? "rounded-[50%]" : node.shape === "rounded" ? "rounded-[28px]" : "rounded-lg",
      )}
      style={{ ...place, ...style }}
    >
      {text}
    </div>
  );
}
