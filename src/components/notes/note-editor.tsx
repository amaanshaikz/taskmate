"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ArrowLeft, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { FILE_SCHEME, MAX_TITLE } from "@/lib/note";
import { copiedDiagram } from "@/lib/board-clipboard";
import { ATTACHMENT_BUCKET, IMAGE_TYPES, MAX_FILE_BYTES, formatBytes } from "@/lib/attachments";
import { saveNoteAction } from "@/app/(app)/notes/actions";
import { AskAI, useAssistantPage } from "@/components/chat/assistant";
import { useAutosave } from "@/components/use-autosave";
import { SaveProblem, SaveStatus } from "@/components/save-status";
import { noteExtensions, parseNote } from "./extensions";
import { NoteToolbar } from "./note-toolbar";

type Note = { title: string; content: string };

/** Plain text that was clearly written as Markdown, so it's pasted formatted. */
const LOOKS_LIKE_MARKDOWN = /^(#{1,6} \S|\s*[-*+] \S|\s*\d+[.)] \S|> \S|```|\|.+\|\s*$)|\*\*\S[^*\n]*\*\*|\[[^\]\n]+\]\(https?:/m;

const EXTENSIONS = noteExtensions("Write something, or paste a diagram from Plan…");

/** Shows `content` without counting it as an edit. The first load isn't something ⌘Z should undo. */
function showMarkdown(editor: Editor, content: string, first = false) {
  const { from } = editor.state.selection;
  const chain = editor.chain();
  if (first) chain.setMeta("addToHistory", false);
  chain.setContent(parseNote(editor.markdown!, content), { emitUpdate: false }).run();
  editor.commands.setTextSelection(Math.min(from, editor.state.doc.content.size));
}

export function NoteEditor({ note: initial }: { note: Note & { id: string; version: number } }) {
  const [title, setTitle] = useState(initial.title);
  // The Markdown to save. It stays exactly as stored until something is edited here,
  // so just opening a note never saves it.
  const [content, setContent] = useState(initial.content);
  const [selection, setSelection] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const editorRef = useRef<Editor | null>(null);

  const addImages = useCallback(async (files: File[]) => {
    const editor = editorRef.current;
    if (!editor) return;
    setProblem(null);
    const sb = createClient();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) return setProblem("You're signed out. Reload the page and sign in again.");
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        setProblem(`"${file.name}" can't go in a note. Use JPG, PNG, GIF or WebP images.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setProblem(`"${file.name}" is over ${formatBytes(MAX_FILE_BYTES)}.`);
        continue;
      }
      const path = `${user.id}/${crypto.randomUUID()}/image.${file.type.split("/")[1]}`;
      const { error } = await sb.storage.from(ATTACHMENT_BUCKET).upload(path, file, { contentType: file.type });
      if (error) {
        setProblem(`Couldn't add "${file.name}": ${error.message}`);
        continue;
      }
      if (editor.isDestroyed) return;
      const alt = file.name.replace(/\.\w+$/, "");
      editor.chain().focus().insertContent({ type: "image", attrs: { src: FILE_SCHEME + path, alt } }).run();
    }
  }, []);

  const editor = useEditor({
    extensions: EXTENSIONS,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "tm-note", "aria-label": "Note", spellcheck: "true" },
      handlePaste(view, event) {
        const data = event.clipboardData;
        const editor = editorRef.current;
        if (!data || !editor || editor.isActive("codeBlock")) return false;
        const text = data.getData("text/plain");
        const diagram = copiedDiagram(text);
        if (diagram) {
          editor.chain().insertContent([{ type: "diagram", attrs: { diagram } }, { type: "paragraph" }]).scrollIntoView().run();
          return true;
        }
        const html = data.getData("text/html");
        const files = Array.from(data.files).filter((f) => f.type.startsWith("image/"));
        // Office apps and web pages put a picture of the text next to the text: prefer the text.
        if (files.length && !text.trim()) {
          void addImages(files);
          return true;
        }
        if (!html && LOOKS_LIKE_MARKDOWN.test(text)) {
          editor.chain().insertContent(parseNote(editor.markdown!, text).content ?? []).scrollIntoView().run();
          return true;
        }
        return false;
      },
      handleDrop(view, event, _slice, moved) {
        const files = moved ? [] : Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (pos) editorRef.current?.commands.setTextSelection(pos.pos);
        void addImages(files);
        return true;
      },
      handleClick(_view, _pos, event) {
        const link = (event.target as HTMLElement).closest?.("a[href]");
        if (!link || !(event.metaKey || event.ctrlKey)) return false;
        window.open((link as HTMLAnchorElement).href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    onBeforeCreate: ({ editor }) => {
      editorRef.current = editor;
    },
    onCreate: ({ editor }) => {
      showMarkdown(editor, initial.content, true);
      // A titled but empty note is ready to write in; a brand-new one starts at its title.
      if (!initial.content.trim() && initial.title !== "Untitled note") editor.commands.focus("end");
    },
    onUpdate: ({ editor }) => setContent(editor.getMarkdown().trim()),
    onSelectionUpdate: ({ editor }) => {
      const { from, to } = editor.state.selection;
      setSelection(editor.state.doc.textBetween(from, to, "\n").trim() || null);
    },
  });

  const body = useMemo(() => JSON.stringify({ title, content }), [title, content]);
  const save = useAutosave<Note>({
    version: initial.version,
    body,
    save: (v, b) => saveNoteAction(initial.id, v, JSON.parse(b) as Note),
    fetchLatest: async () => {
      const { data } = await createClient().from("notes").select("title,content,version").eq("id", initial.id).maybeSingle();
      return data ? { version: data.version as number, content: { title: data.title as string, content: data.content as string } } : null;
    },
    apply: (n) => {
      setTitle(n.title);
      setContent(n.content);
      setSelection(null);
      if (editorRef.current && !editorRef.current.isDestroyed) showMarkdown(editorRef.current, n.content);
      return JSON.stringify(n);
    },
  });

  // A long title wraps onto more lines.
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (initial.title === "Untitled note" && !initial.content.trim()) titleRef.current?.select();
  }, [initial.title, initial.content]);

  const { flushNow, checkRemote } = save;
  useAssistantPage(
    useMemo(
      () => ({
        note: {
          id: initial.id,
          title,
          selection,
          onClearSelection: () => {
            const editor = editorRef.current;
            editor?.commands.setTextSelection(editor.state.selection.to);
          },
          beforeSend: flushNow,
          onChanged: () => void checkRemote(),
        },
      }),
      [initial.id, title, selection, flushNow, checkRemote],
    ),
  );

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2 md:px-3">
        <Link
          href="/notes"
          aria-label="All notes"
          title="All notes"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">{editor && <NoteToolbar editor={editor} onImages={addImages} onProblem={setProblem} />}</div>
        <SaveStatus save={save} />
        <AskAI title="Ask the assistant about this note, or to edit it" className="ml-1" labelClass="max-sm:hidden" />
      </div>

      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-x-0 top-2 z-10 flex justify-center px-2 empty:hidden">
          <SaveProblem save={save} noun="note" listHref="/notes" listLabel="All notes" />
        </div>
        <div className="h-full overflow-y-auto">
          <div className="mx-auto flex min-h-full max-w-3xl flex-col px-5 pt-8 md:px-10 md:pt-12">
            {problem && (
              <p className="mb-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger">
                <span className="flex-1">{problem}</span>
                <button aria-label="Dismiss" onClick={() => setProblem(null)}>
                  <X className="size-4" />
                </button>
              </p>
            )}
            <textarea
              ref={titleRef}
              value={title}
              rows={1}
              maxLength={MAX_TITLE}
              aria-label="Note title"
              placeholder="Untitled note"
              onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
              onKeyDown={(e) => {
                if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "ArrowDown") {
                  e.preventDefault();
                  // Tiptap's focus waits a frame, and fast typing would still land in the title.
                  editor?.view.focus();
                  editor?.commands.focus("start");
                }
              }}
              className="field-sizing-content w-full resize-none bg-transparent text-[30px] leading-tight font-semibold tracking-tight outline-none placeholder:text-subtle-foreground focus-visible:outline-none max-md:text-[25px]"
            />
            <EditorContent editor={editor} className="mt-4 flex flex-1 flex-col" />
          </div>
        </div>
      </div>
    </div>
  );
}
