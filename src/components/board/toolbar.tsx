"use client";

import { useMemo, useState } from "react";
import { Dialog } from "radix-ui";
import {
  Circle,
  Copy,
  WandSparkles,
  Diamond,
  Frame,
  ListChecks,
  ListTodo,
  NotebookPen,
  Pencil,
  Redo2,
  RectangleHorizontal,
  Search,
  Spline,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BOARD_COLOR_KEYS,
  BOARD_COLORS,
  type BoardColor,
  type BoardEdge,
  type BoardNode,
  type NodeKind,
  type ShapeKind,
  type TextSize,
} from "@/lib/board";
import { dueLabel } from "@/lib/dates";
import { categoryHex, type Category, type Task } from "@/lib/types";

export type Tool = { kind: NodeKind; shape?: ShapeKind };

const TOOLS: { tool: Tool | "task"; label: string; key: string; icon: React.ElementType }[] = [
  { tool: { kind: "sticky" }, label: "Sticky note", key: "S", icon: StickyNote },
  { tool: { kind: "shape", shape: "box" }, label: "Box", key: "R", icon: Square },
  { tool: { kind: "shape", shape: "rounded" }, label: "Rounded box", key: "U", icon: RectangleHorizontal },
  { tool: { kind: "shape", shape: "diamond" }, label: "Diamond (decision)", key: "D", icon: Diamond },
  { tool: { kind: "shape", shape: "circle" }, label: "Circle", key: "O", icon: Circle },
  { tool: { kind: "text" }, label: "Text", key: "T", icon: Type },
  { tool: { kind: "frame" }, label: "Frame (group an area)", key: "F", icon: Frame },
  { tool: "task", label: "Task card", key: "K", icon: ListTodo },
];

export const TOOL_KEYS: Record<string, Tool | "task"> = Object.fromEntries(
  TOOLS.map((t) => [t.key.toLowerCase(), t.tool]),
);

function IconButton({
  label,
  onClick,
  disabled,
  active,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35 max-sm:size-8 [&_svg]:size-[18px]",
        active && "bg-muted text-foreground",
        danger && "hover:bg-danger-soft hover:text-danger",
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <span className="mx-0.5 h-5 w-px shrink-0 bg-border" />;

/** The bottom bar: one button per kind of item, then undo / redo. */
export function Toolbar({
  onAdd,
  onPickTask,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: {
  onAdd: (tool: Tool) => void;
  onPickTask: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}) {
  return (
    <div className="pointer-events-auto flex max-w-[calc(100cqw-16px)] items-center gap-0.5 overflow-x-auto rounded-2xl border border-border bg-card/95 p-1 shadow-card backdrop-blur [scrollbar-width:none]">
      {TOOLS.map(({ tool, label, key, icon: Icon }) => (
        <IconButton
          key={key}
          label={`${label} (${key})`}
          onClick={() => (tool === "task" ? onPickTask() : onAdd(tool))}
        >
          <Icon />
        </IconButton>
      ))}
      <Divider />
      <IconButton label="Undo (⌘Z)" onClick={onUndo} disabled={!canUndo}>
        <Undo2 />
      </IconButton>
      <IconButton label="Redo (⇧⌘Z)" onClick={onRedo} disabled={!canRedo}>
        <Redo2 />
      </IconButton>
    </div>
  );
}

function Swatch({ color, active, onClick }: { color: BoardColor; active: boolean; onClick: () => void }) {
  const hex = BOARD_COLORS[color].hex;
  return (
    <button
      type="button"
      title={BOARD_COLORS[color].label}
      aria-label={BOARD_COLORS[color].label}
      onClick={onClick}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-110",
        active && "ring-2 ring-accent ring-offset-2 ring-offset-card",
      )}
    >
      <span
        className="size-5 rounded-full border border-black/10 dark:border-white/15"
        style={{ background: hex ?? "var(--muted)" }}
      />
    </button>
  );
}

const SHAPE_ICONS: Record<ShapeKind, React.ElementType> = {
  box: Square,
  rounded: RectangleHorizontal,
  diamond: Diamond,
  circle: Circle,
};

/** Appears at the top while something is selected: colors, shape, size, label, duplicate, delete. */
export function SelectionBar({
  nodes,
  edges,
  onColor,
  onShape,
  onTextSize,
  onEdit,
  onDashed,
  onDuplicate,
  onDelete,
  onToTasks,
  onNote,
  onTidy,
}: {
  nodes: BoardNode[];
  edges: BoardEdge[];
  onColor: (c: BoardColor) => void;
  onShape: (s: ShapeKind) => void;
  onTextSize: (s: TextSize) => void;
  onEdit: () => void;
  onDashed: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Sends the selected items to the assistant to become tasks. */
  onToTasks: () => void;
  /** Puts the selected items in a note as a diagram. */
  onNote: () => void;
  /** Lines up the selection (or a frame's contents); missing when there's nothing to tidy. */
  onTidy?: () => void;
}) {
  if (!nodes.length && !edges.length) return null;
  const colorable = nodes.filter((n) => n.type === "sticky" || n.type === "shape" || n.type === "frame");
  const allShapes = nodes.length > 0 && nodes.every((n) => n.type === "shape");
  const allText = nodes.length > 0 && nodes.every((n) => n.type === "text");
  const single = nodes.length + edges.length === 1;
  const editable = single && (nodes[0] ? nodes[0].type !== "task" : true);
  const currentColor = colorable.length
    ? (colorable[0].data.color ?? (colorable[0].type === "sticky" ? "yellow" : "neutral"))
    : null;
  const onlyEdges = !nodes.length;
  const canMakeTasks = nodes.some((n) => n.type === "frame" || (n.type !== "task" && !!n.data.text?.trim()));

  return (
    <div className="pointer-events-auto flex max-w-[calc(100cqw-16px)] items-center gap-0.5 overflow-x-auto rounded-2xl border border-border bg-card/95 p-1 shadow-card backdrop-blur [scrollbar-width:none]">
      {canMakeTasks && (
        <>
          <button
            type="button"
            onClick={onToTasks}
            title="Ask the assistant to turn the selected notes into tasks (you approve each one)"
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-accent-soft px-2.5 text-[13px] font-medium text-accent-soft-foreground transition-colors hover:bg-accent hover:text-accent-foreground max-sm:h-8"
          >
            <ListChecks className="size-4" />
            Turn into tasks
          </button>
          <Divider />
        </>
      )}
      {colorable.length > 0 && (
        <>
          <div className="flex items-center gap-0.5 px-1">
            {BOARD_COLOR_KEYS.map((c) => (
              <Swatch key={c} color={c} active={currentColor === c} onClick={() => onColor(c)} />
            ))}
          </div>
          <Divider />
        </>
      )}
      {allShapes && (
        <>
          {(Object.keys(SHAPE_ICONS) as ShapeKind[]).map((s) => {
            const Icon = SHAPE_ICONS[s];
            return (
              <IconButton key={s} label={s[0].toUpperCase() + s.slice(1)} active={nodes.every((n) => (n.data.shape ?? "box") === s)} onClick={() => onShape(s)}>
                <Icon />
              </IconButton>
            );
          })}
          <Divider />
        </>
      )}
      {allText && (
        <>
          {(["sm", "md", "lg"] as TextSize[]).map((s) => (
            <IconButton
              key={s}
              label={{ sm: "Small text", md: "Medium text", lg: "Heading" }[s]}
              active={nodes.every((n) => (n.data.size ?? "md") === s)}
              onClick={() => onTextSize(s)}
            >
              <span className={cn("font-semibold", s === "sm" && "text-[12px]", s === "md" && "text-[14px]", s === "lg" && "text-[17px]")}>
                {s === "sm" ? "S" : s === "md" ? "M" : "L"}
              </span>
            </IconButton>
          ))}
          <Divider />
        </>
      )}
      {editable && (
        <IconButton label={onlyEdges ? "Edit label" : "Edit text (Enter)"} onClick={onEdit}>
          <Pencil />
        </IconButton>
      )}
      {onlyEdges && (
        <IconButton label="Dashed line" active={edges.every((e) => e.data?.dashed)} onClick={onDashed}>
          <Spline />
        </IconButton>
      )}
      {onTidy && (
        <IconButton label="Tidy up: line these up neatly (⇧T)" onClick={onTidy}>
          <WandSparkles />
        </IconButton>
      )}
      {nodes.length > 0 && (
        <IconButton label="Add to a note" onClick={onNote}>
          <NotebookPen />
        </IconButton>
      )}
      {nodes.length > 0 && (
        <IconButton label="Duplicate (⌘D)" onClick={onDuplicate}>
          <Copy />
        </IconButton>
      )}
      <IconButton label="Delete" danger onClick={onDelete}>
        <Trash2 />
      </IconButton>
    </div>
  );
}

/** Picks one of your open tasks to place on the board as a live task card. */
export function TaskPicker({
  open,
  onOpenChange,
  tasks,
  categories,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tasks: Task[];
  categories: Map<string, Category>;
  onPick: (task: Task) => void;
}) {
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks
      .filter((t) => t.status !== "done" && !t.parent_id)
      .filter((t) => !q || t.title.toLowerCase().includes(q))
      .slice(0, 100);
  }, [tasks, query]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setQuery("");
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12dvh] left-1/2 z-50 flex max-h-[70dvh] w-[calc(100vw-24px)] max-w-md -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
        >
          <div className="flex items-center gap-2 border-b border-border px-3.5">
            <Search className="size-4 text-subtle-foreground" />
            <Dialog.Title className="sr-only">Add a task card</Dialog.Title>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && list[0]) onPick(list[0]);
              }}
              placeholder="Find a task to add…"
              className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-subtle-foreground focus-visible:outline-none"
            />
            <Dialog.Close className="flex size-8 items-center justify-center rounded-lg text-subtle-foreground hover:bg-muted" aria-label="Close">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {list.length === 0 && (
              <p className="px-3 py-8 text-center text-[14px] text-muted-foreground">
                {query ? "No open tasks match." : "No open tasks yet. Add some from Tasks or the assistant."}
              </p>
            )}
            {list.map((t) => {
              const c = t.category_id ? categories.get(t.category_id) : undefined;
              const due = dueLabel(t);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onPick(t)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left hover:bg-muted"
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ background: c ? categoryHex(c.color) : "var(--border-strong)" }} />
                  <span className="min-w-0 flex-1 truncate text-[14px]">{t.title}</span>
                  {due && <span className="shrink-0 text-[12px] text-subtle-foreground">{due}</span>}
                </button>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
