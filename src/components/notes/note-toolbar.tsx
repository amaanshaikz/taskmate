"use client";

import { useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { DropdownMenu, Popover } from "radix-ui";
import {
  Bold,
  ChevronDown,
  Code,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Redo2,
  Shapes,
  SquareCode,
  Strikethrough,
  Table as TableIcon,
  TextQuote,
  Undo2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { boardDiagramAction } from "@/app/(app)/notes/actions";
import { PickerDialog } from "./picker-dialog";

async function loadBoards() {
  const { data, error } = await createClient()
    .from("boards")
    .select("id,title,updated_at")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((b) => ({
    id: b.id as string,
    title: b.title as string,
    detail: formatDistanceToNow(new Date(b.updated_at), { addSuffix: true }),
  }));
}

function Tool({ label, active, className, ...props }: { label: string; active?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()} // keep the text selected
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4",
        active && "bg-muted text-foreground",
        className,
      )}
      {...props}
    />
  );
}

const Gap = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;
const menu = "z-50 min-w-44 rounded-xl border border-border bg-card p-1 shadow-card";
const item =
  "flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] outline-none data-highlighted:bg-muted data-disabled:opacity-40 [&_svg]:size-4 [&_svg]:text-muted-foreground";

export function NoteToolbar({
  editor,
  onImages,
  onProblem,
}: {
  editor: Editor;
  onImages: (files: File[]) => void;
  onProblem: (message: string | null) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [boardError, setBoardError] = useState<string | null>(null);
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive("heading", { level: 1 }) ? "Heading 1" : e.isActive("heading", { level: 2 }) ? "Heading 2" : e.isActive("heading", { level: 3 }) ? "Heading 3" : "Text",
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      tasks: e.isActive("taskList"),
      quote: e.isActive("blockquote"),
      table: e.isActive("table"),
      undo: e.can().undo(),
      redo: e.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();

  async function addBoard(id: string) {
    setBusy(id);
    setBoardError(null);
    try {
      const res = await boardDiagramAction(id);
      if (!res.ok) return setBoardError(res.error);
      setBoardsOpen(false);
      onProblem(null);
      run().insertContent([{ type: "diagram", attrs: { diagram: res.diagram } }, { type: "paragraph" }]).run();
    } catch {
      setBoardError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div role="toolbar" aria-label="Formatting" className="flex w-max items-center">
      <Tool label="Undo (⌘Z)" disabled={!on.undo} onClick={() => run().undo().run()}>
        <Undo2 />
      </Tool>
      <Tool label="Redo (⇧⌘Z)" disabled={!on.redo} onClick={() => run().redo().run()}>
        <Redo2 />
      </Tool>
      <Gap />

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Tool label="Text style" className="w-auto gap-1 px-2 text-[13px] font-medium whitespace-nowrap">
            {on.style} <ChevronDown />
          </Tool>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={menu} onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenu.Item className={item} onSelect={() => run().setParagraph().run()}>
              Text
            </DropdownMenu.Item>
            {([1, 2, 3] as const).map((level) => (
              <DropdownMenu.Item
                key={level}
                className={cn(item, "font-semibold", { 1: "text-[18px]", 2: "text-[16px]", 3: "text-[14.5px]" }[level])}
                onSelect={() => run().setHeading({ level }).run()}
              >
                Heading {level}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <Tool label="Bold (⌘B)" active={on.bold} onClick={() => run().toggleBold().run()}>
        <Bold />
      </Tool>
      <Tool label="Italic (⌘I)" active={on.italic} onClick={() => run().toggleItalic().run()}>
        <Italic />
      </Tool>
      <Tool label="Strikethrough" active={on.strike} onClick={() => run().toggleStrike().run()}>
        <Strikethrough />
      </Tool>
      <Tool label="Code" active={on.code} onClick={() => run().toggleCode().run()}>
        <Code />
      </Tool>
      <LinkTool editor={editor} active={on.link} />
      <Gap />

      <Tool label="Bulleted list" active={on.bullet} onClick={() => run().toggleBulletList().run()}>
        <List />
      </Tool>
      <Tool label="Numbered list" active={on.ordered} onClick={() => run().toggleOrderedList().run()}>
        <ListOrdered />
      </Tool>
      <Tool label="Checklist" active={on.tasks} onClick={() => run().toggleTaskList().run()}>
        <ListChecks />
      </Tool>
      <Gap />

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Tool label="Insert" className="w-auto gap-1 px-2 text-[13px] font-medium">
            <Plus /> Insert
          </Tool>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={menu} onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenu.Item
              className={item}
              onSelect={() => {
                setBoardError(null);
                setBoardsOpen(true);
              }}
            >
              <Shapes /> Diagram from Plan
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => picker.current?.click()}>
              <ImageIcon /> Image
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} disabled={on.table} onSelect={() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
              <TableIcon /> Table
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => run().toggleBlockquote().run()}>
              <TextQuote /> {on.quote ? "Remove quote" : "Quote"}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => run().toggleCodeBlock().run()}>
              <SquareCode /> Code block
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => run().setHorizontalRule().run()}>
              <Minus /> Divider
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {on.table && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Tool label="Edit table" className="w-auto gap-1 px-2 text-[13px] font-medium">
              <TableIcon /> <ChevronDown />
            </Tool>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={4} className={menu} onCloseAutoFocus={(e) => e.preventDefault()}>
              <DropdownMenu.Item className={item} onSelect={() => run().addRowAfter().run()}>Add row below</DropdownMenu.Item>
              <DropdownMenu.Item className={item} onSelect={() => run().addColumnAfter().run()}>Add column right</DropdownMenu.Item>
              <DropdownMenu.Item className={item} onSelect={() => run().deleteRow().run()}>Delete row</DropdownMenu.Item>
              <DropdownMenu.Item className={item} onSelect={() => run().deleteColumn().run()}>Delete column</DropdownMenu.Item>
              <DropdownMenu.Item className={cn(item, "text-danger")} onSelect={() => run().deleteTable().run()}>Delete table</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}

      <input
        ref={picker}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          onImages(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <PickerDialog
        open={boardsOpen}
        onOpenChange={setBoardsOpen}
        title="Add a diagram from Plan"
        placeholder="Which board?"
        empty="No boards yet. Make one in Plan first."
        load={loadBoards}
        onPick={(id) => void addBoard(id)}
        busyId={busy}
        error={boardError}
      />
    </div>
  );
}

function LinkTool({ editor, active }: { editor: Editor; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");

  function apply() {
    const href = url.trim();
    setOpen(false);
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!href) return void chain.unsetLink().run();
    const full = /^(https?:|mailto:|tel:)/i.test(href) ? href : `https://${href}`;
    if (editor.state.selection.empty && !active) {
      editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href: full } }] }).run();
    } else chain.setLink({ href: full }).run();
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        if (o) setUrl((editor.getAttributes("link").href as string | undefined) ?? "");
        setOpen(o);
      }}
    >
      <Popover.Trigger asChild>
        <Tool label="Link" active={active}>
          <LinkIcon />
        </Tool>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="z-50 flex w-72 gap-1.5 rounded-xl border border-border bg-card p-1.5 shadow-card" onCloseAutoFocus={(e) => e.preventDefault()}>
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && apply()}
            placeholder="Paste a link"
            aria-label="Link address"
            className="h-8 min-w-0 flex-1 rounded-lg bg-muted px-2.5 text-[13.5px] outline-none"
          />
          <button type="button" onClick={apply} className="h-8 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-foreground">
            {active && !url.trim() ? "Remove" : "Save"}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
