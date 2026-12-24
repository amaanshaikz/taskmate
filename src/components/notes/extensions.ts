// What a note can contain, and how it reads and writes as Markdown.

import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown, type MarkdownManager } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { DIAGRAM_LANG, FILE_SCHEME, diagramBlock, diagramOutline, parseDiagram, type Diagram } from "@/lib/note";
import { DiagramNodeView, ImageNodeView } from "./node-views";

const OPEN = "```" + DIAGRAM_LANG;
const BLOCK = new RegExp(`^${OPEN}[ \\t]*\\n([^\\n]*)\\n\`\`\`[ \\t]*(?:\\n|$)`);

/** A picture of board items. The whole diagram is one attribute, so it moves and deletes as one thing. */
export const DiagramNode = Node.create({
  name: "diagram",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      diagram: {
        default: null,
        parseHTML: (el) => parseDiagram(el.getAttribute("data-taskmate-diagram") ?? ""),
        renderHTML: (attrs) => ({ "data-taskmate-diagram": JSON.stringify(attrs.diagram) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-taskmate-diagram]" }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const d = node.attrs.diagram as Diagram | null;
    // The words inside are what other apps get when a diagram is copied out.
    return ["div", mergeAttributes(HTMLAttributes), d ? `[Diagram: ${d.title}]` : ""];
  },
  renderText({ node }) {
    const d = node.attrs.diagram as Diagram | null;
    return d ? diagramOutline(d) : "";
  },
  markdownTokenizer: {
    name: "diagram",
    level: "block",
    start: (src: string) => src.indexOf(OPEN),
    tokenize: (src: string) => {
      const m = BLOCK.exec(src);
      const diagram = m && parseDiagram(m[1]);
      return m && diagram ? { type: "diagram", raw: m[0], diagram } : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: "diagram", attrs: { diagram: token.diagram } }),
  renderMarkdown: (node) => (node.attrs?.diagram ? diagramBlock(node.attrs.diagram as Diagram) : ""),
  addNodeView() {
    return ReactNodeViewRenderer(DiagramNodeView);
  },
});

const safeSrc = (src: string | null | undefined) => (src && (src.startsWith(FILE_SCHEME) || /^https?:\/\//i.test(src)) ? src : null);

/** A pasted picture (kept in the user's private files), or one from the web. */
export const ImageNode = Node.create({
  name: "image",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, alt: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "img[src]", getAttrs: (el) => (safeSrc(el.getAttribute("src")) ? null : false) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes)];
  },
  markdownTokenName: "image",
  parseMarkdown: (token) => {
    const src = safeSrc(token.href as string);
    return src ? { type: "image", attrs: { src, alt: (token.text as string) ?? "" } } : { type: "text", text: token.raw || " " };
  },
  renderMarkdown: (node) =>
    node.attrs?.src ? `![${String(node.attrs.alt ?? "").replace(/[[\]\\\n]/g, " ")}](${String(node.attrs.src).replace(/[\s()]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)})` : "",
  addNodeView() {
    return ReactNodeViewRenderer(ImageNodeView);
  },
});

export function noteExtensions(placeholder: string) {
  return [
    StarterKit.configure({
      underline: false, // Markdown has no underline, so it wouldn't be kept
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, defaultProtocol: "https", HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Placeholder.configure({ placeholder }),
    DiagramNode,
    ImageNode,
    Markdown,
  ];
}

const HOLDS_TEXT = new Set(["paragraph", "heading", "codeBlock"]);
const INLINE = new Set(["text", "image", "hardBreak"]);

/** Reads Markdown into the editor's format. An image alone on a line comes back loose, so it's put in a paragraph. */
export function parseNote(manager: MarkdownManager, markdown: string): JSONContent {
  const fix = (node: JSONContent): JSONContent => {
    if (!node.content || HOLDS_TEXT.has(node.type ?? "")) return node;
    return {
      ...node,
      content: node.content.map((c) => (INLINE.has(c.type ?? "") ? { type: "paragraph", content: [c] } : fix(c))),
    };
  };
  const doc = fix(manager.parse(markdown));
  return doc.content?.length ? doc : { type: "doc", content: [{ type: "paragraph" }] };
}
