"use client";

import { memo, useLayoutEffect, useRef, useState } from "react";
import {
  Handle,
  NodeResizeControl,
  NodeResizer,
  Position,
  ResizeControlVariant,
  type NodeProps,
} from "@xyflow/react";
import { Check, CircleSlash } from "lucide-react";
import { cn } from "@/lib/utils";
import { colorStyle, SIDES, type BoardNode, type Side, type TextSize } from "@/lib/board";
import { dueLabel, isOverdue } from "@/lib/dates";
import { categoryHex } from "@/lib/types";
import { useBoard } from "./board-context";

const SIDE_POSITION: Record<Side, Position> = {
  t: Position.Top,
  r: Position.Right,
  b: Position.Bottom,
  l: Position.Left,
};

/** Connection points on all four sides; any of them can start or end an arrow. */
function Handles() {
  return (
    <>
      {SIDES.map((s) => (
        <Handle key={s} id={s} type="source" position={SIDE_POSITION[s]} className="tm-handle" />
      ))}
    </>
  );
}

function Resizer({ visible, minWidth = 64, minHeight = 40 }: { visible: boolean; minWidth?: number; minHeight?: number }) {
  const { snapshot, regroupAll } = useBoard();
  return (
    <NodeResizer
      isVisible={visible}
      minWidth={minWidth}
      minHeight={minHeight}
      onResizeStart={snapshot}
      onResizeEnd={regroupAll}
      lineClassName="tm-resize-line"
      handleClassName="tm-resize-handle"
    />
  );
}

/** Width-only resizing, for items whose height follows their content. */
function WidthResizer({ visible, minWidth = 80 }: { visible: boolean; minWidth?: number }) {
  const { snapshot } = useBoard();
  if (!visible) return null;
  return (
    <>
      {(["left", "right"] as const).map((p) => (
        <NodeResizeControl
          key={p}
          position={p}
          variant={ResizeControlVariant.Line}
          resizeDirection="horizontal"
          minWidth={minWidth}
          onResizeStart={snapshot}
          className="tm-resize-line"
        />
      ))}
    </>
  );
}

// ── Text editing ─────────────────────────────────

function TextEditor({
  id,
  initial,
  className,
  autoGrow,
  placeholder,
  selectAll,
}: {
  id: string;
  initial: string;
  className?: string;
  autoGrow?: boolean;
  placeholder?: string;
  /** Select the existing text (so typing replaces it), instead of putting the caret at the end. */
  selectAll?: boolean;
}) {
  const { commitText } = useBoard();
  const [draft, setDraft] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A new item stays hidden until React Flow has measured it, and hidden fields
    // can't take focus, so keep trying for a few frames.
    let raf = 0;
    let tries = 0;
    const focus = () => {
      el.focus({ preventScroll: true });
      if (document.activeElement !== el && tries++ < 30) {
        raf = requestAnimationFrame(focus);
        return;
      }
      if (selectAll) el.select();
      else el.setSelectionRange(el.value.length, el.value.length);
    };
    focus();
    return () => cancelAnimationFrame(raf);
  }, [selectAll]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !autoGrow) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, autoGrow]);

  return (
    <textarea
      ref={ref}
      value={draft}
      placeholder={placeholder}
      maxLength={5000}
      rows={1}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commitText(id, draft)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cn(
        "nodrag nowheel nopan block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-subtle-foreground",
        !autoGrow && "h-full",
        className,
      )}
    />
  );
}

function Text({
  id,
  text,
  editing,
  className,
  placeholder,
  autoGrow,
}: {
  id: string;
  text?: string;
  editing: boolean;
  className?: string;
  placeholder: string;
  autoGrow?: boolean;
}) {
  if (editing) {
    return <TextEditor id={id} initial={text ?? ""} className={className} autoGrow={autoGrow} placeholder={placeholder} />;
  }
  return (
    <div className={cn("w-full break-words whitespace-pre-wrap", className, !text && "text-subtle-foreground/70")}>
      {text || placeholder}
    </div>
  );
}

const selectedRing = "outline-2 outline-offset-2 outline-accent";

// ── Sticky note ──────────────────────────────────

export const StickyNode = memo(function StickyNode({ id, data, selected }: NodeProps<BoardNode>) {
  const { editingId } = useBoard();
  const editing = editingId === id;
  return (
    <>
      <Resizer visible={!!selected && !editing} minWidth={96} minHeight={64} />
      <Handles />
      <div
        className={cn(
          "h-full w-full overflow-hidden rounded-[6px] border p-3.5 text-[15px] leading-snug text-foreground",
          "shadow-[0_1px_2px_rgba(0,0,0,0.05),0_8px_20px_-8px_rgba(0,0,0,0.25)]",
          selected && selectedRing,
        )}
        style={colorStyle(data.color ?? "yellow", "sticky")}
      >
        <Text id={id} text={data.text} editing={editing} placeholder="Type a note…" />
      </div>
    </>
  );
});

// ── Shapes: box, rounded box, diamond, circle ────

export const ShapeNode = memo(function ShapeNode({ id, data, selected }: NodeProps<BoardNode>) {
  const { editingId } = useBoard();
  const editing = editingId === id;
  const shape = data.shape ?? "box";
  const style = colorStyle(data.color, "shape");
  const stroke = selected ? "var(--accent)" : style.borderColor;
  const svgShape = shape === "diamond" || shape === "circle";

  return (
    <>
      <Resizer visible={!!selected && !editing} minWidth={48} minHeight={32} />
      <Handles />
      <div
        className={cn(
          "relative flex h-full w-full items-center justify-center text-center text-[14px] leading-snug text-foreground",
          !svgShape && "border-[1.5px]",
          shape === "box" && "rounded-[8px]",
          shape === "rounded" && "rounded-[28px]",
        )}
        style={svgShape ? undefined : { background: style.background, borderColor: stroke }}
      >
        {svgShape && (
          <svg className="absolute inset-0 h-full w-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden>
            {shape === "diamond" ? (
              <polygon
                points="50,1 99,50 50,99 1,50"
                vectorEffect="non-scaling-stroke"
                style={{ fill: style.background, stroke, strokeWidth: 1.5, strokeLinejoin: "round" }}
              />
            ) : (
              <ellipse
                cx="50"
                cy="50"
                rx="49.5"
                ry="49.5"
                vectorEffect="non-scaling-stroke"
                style={{ fill: style.background, stroke, strokeWidth: 1.5 }}
              />
            )}
          </svg>
        )}
        <div
          className={cn(
            "relative flex max-h-full w-full items-center justify-center overflow-hidden",
            shape === "diamond" ? "px-[22%] py-[18%]" : shape === "circle" ? "px-[16%] py-[14%]" : "px-3 py-2",
            editing && "h-full",
          )}
        >
          <Text id={id} text={data.text} editing={editing} placeholder="Label" className="text-center" />
        </div>
      </div>
    </>
  );
});

// ── Free text ────────────────────────────────────

const TEXT_SIZE: Record<TextSize, string> = {
  sm: "text-[14px] leading-snug",
  md: "text-[18px] leading-snug",
  lg: "text-[28px] leading-tight font-semibold tracking-tight",
};

export const TextNode = memo(function TextNode({ id, data, selected }: NodeProps<BoardNode>) {
  const { editingId } = useBoard();
  const editing = editingId === id;
  return (
    <>
      <WidthResizer visible={!!selected && !editing} minWidth={60} />
      <Handles />
      <div className={cn("rounded-md px-1.5 py-1 text-foreground", TEXT_SIZE[data.size ?? "md"], selected && selectedRing)}>
        <Text id={id} text={data.text} editing={editing} placeholder="Text" autoGrow />
      </div>
    </>
  );
});

// ── Frame (a titled area that groups items) ──────

export const FrameNode = memo(function FrameNode({ id, data, selected }: NodeProps<BoardNode>) {
  const { editingId } = useBoard();
  const editing = editingId === id;
  const style = colorStyle(data.color, "frame");
  return (
    <>
      <Resizer visible={!!selected && !editing} minWidth={160} minHeight={120} />
      <div
        className={cn("h-full w-full rounded-2xl border-[1.5px] border-dashed", selected && "border-solid")}
        style={{ background: style.background, borderColor: selected ? "var(--accent)" : style.borderColor }}
      />
      {/* The title is the frame's grab handle; its empty middle lets clicks through to the canvas. */}
      <div className="tm-frame-title absolute -top-8 left-0 flex h-7 max-w-full items-center">
        <div
          className={cn(
            "max-w-[480px] truncate rounded-lg px-2 py-1 text-[13px] font-medium text-muted-foreground hover:bg-muted",
            selected && "bg-muted text-foreground",
          )}
        >
          {editing ? (
            <TextEditor id={id} initial={data.text ?? ""} placeholder="Frame title" autoGrow selectAll className="w-56 font-medium text-foreground" />
          ) : (
            data.text || "Frame"
          )}
        </div>
      </div>
    </>
  );
});

// ── Task card (linked to a real task) ────────────

export const TaskNode = memo(function TaskNode({ data, selected }: NodeProps<BoardNode>) {
  const { tasks, categories, toggleTask } = useBoard();
  const task = data.taskId ? tasks.get(data.taskId) : undefined;

  if (!task) {
    return (
      <>
        <WidthResizer visible={!!selected} minWidth={180} />
        <Handles />
        <div
          className={cn(
            "flex items-center gap-2 rounded-xl border border-dashed border-border-strong bg-card px-3.5 py-3 text-[13.5px] text-subtle-foreground",
            selected && selectedRing,
          )}
        >
          <CircleSlash className="size-4 shrink-0" /> Task deleted
        </div>
      </>
    );
  }

  const done = task.status === "done";
  const category = task.category_id ? categories.get(task.category_id) : undefined;
  const due = dueLabel(task);
  const overdue = !done && isOverdue(task);

  return (
    <>
      <WidthResizer visible={!!selected} minWidth={180} />
      <Handles />
      <div
        className={cn(
          "flex items-start gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3 shadow-sm",
          selected && selectedRing,
        )}
        title="Double-click to open the task"
      >
        <button
          type="button"
          aria-label={done ? "Mark as not done" : "Mark as done"}
          onClick={() => toggleTask(task)}
          className={cn(
            "nodrag mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
            done ? "border-accent bg-accent text-accent-foreground" : "border-subtle-foreground hover:border-accent",
          )}
        >
          {done && <Check className="size-3" strokeWidth={3} />}
        </button>
        <div className="min-w-0 flex-1">
          <p className={cn("text-[14px] leading-snug font-medium break-words", done && "text-subtle-foreground line-through")}>
            {task.title}
          </p>
          {(due || category) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted-foreground">
              {due && <span className={cn(overdue && "text-danger")}>{due}</span>}
              {category && (
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: categoryHex(category.color) }} />
                  {category.name}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
});

export const NODE_TYPES = {
  sticky: StickyNode,
  shape: ShapeNode,
  text: TextNode,
  frame: FrameNode,
  task: TaskNode,
};
