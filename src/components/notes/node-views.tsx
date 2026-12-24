"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { ExternalLink, ImageOff, Loader2, RefreshCw, Shapes, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { ATTACHMENT_BUCKET } from "@/lib/attachments";
import { FILE_SCHEME, type Diagram } from "@/lib/note";
import { boardDiagramAction } from "@/app/(app)/notes/actions";
import { DiagramView } from "./diagram-view";

const tool =
  "flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60 [&_svg]:size-3.5";

export function DiagramNodeView({ node, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const diagram = node.attrs.diagram as Diagram | null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!diagram) return <NodeViewWrapper />;

  async function refresh(d: Diagram) {
    setBusy(true);
    setError(null);
    try {
      const res = await boardDiagramAction(d.board!, d.partial ? d.nodes.map((n) => n.id) : undefined);
      if (res.ok) updateAttributes({ diagram: { ...res.diagram, id: d.id } });
      else setError(res.error);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <NodeViewWrapper
      className={cn("my-4 overflow-hidden rounded-xl border border-border bg-background select-none", selected && "ring-2 ring-accent")}
      contentEditable={false}
    >
      <div data-drag-handle className="flex cursor-grab items-center gap-1 border-b border-border bg-card py-1 pr-1 pl-3">
        <Shapes className="size-3.5 shrink-0 text-subtle-foreground" />
        <span className="min-w-0 flex-1 truncate px-1 text-[12.5px] font-medium">{diagram.title}</span>
        {diagram.board && (
          <>
            <button type="button" className={tool} disabled={busy} onClick={() => void refresh(diagram)} title="Bring in the board's latest changes">
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              <span className="max-sm:hidden">Update</span>
            </button>
            <Link href={`/plan/${diagram.board}`} className={tool} title="Open the board">
              <ExternalLink />
              <span className="max-sm:hidden">Open board</span>
            </Link>
          </>
        )}
        <button type="button" className={tool} onClick={deleteNode} aria-label="Remove diagram" title="Remove from this note">
          <Trash2 />
        </button>
      </div>
      {error && <p className="border-b border-border px-3 py-1.5 text-[12.5px] text-danger">{error}</p>}
      <div className="p-2">
        <DiagramView diagram={diagram} />
      </div>
    </NodeViewWrapper>
  );
}

// Private files need a short-lived link to be shown; keep them for as long as the page is open.
const links = new Map<string, Promise<string | null>>();
function linkFor(path: string) {
  let p = links.get(path);
  if (!p) {
    p = createClient()
      .storage.from(ATTACHMENT_BUCKET)
      .createSignedUrl(path, 60 * 60 * 24)
      .then(({ data }) => data?.signedUrl ?? null);
    links.set(path, p);
  }
  return p;
}

export function ImageNodeView({ node, selected }: NodeViewProps) {
  const src = node.attrs.src as string;
  const path = src.startsWith(FILE_SCHEME) ? decodeURIComponent(src.slice(FILE_SCHEME.length)) : null;
  const [link, setLink] = useState<string | null>(path ? null : src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!path) return;
    let live = true;
    linkFor(path).then(
      (url) => live && (url ? setLink(url) : setFailed(true)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [path]);

  return (
    <NodeViewWrapper as="span" className="inline-block max-w-full align-bottom">
      {failed ? (
        <span className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-[13px] text-subtle-foreground">
          <ImageOff className="size-4" /> Image not available
        </span>
      ) : link ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={link}
          alt={node.attrs.alt}
          referrerPolicy="no-referrer"
          data-drag-handle
          onError={() => setFailed(true)}
          className={cn("max-h-[70vh] max-w-full rounded-lg border border-border", selected && "ring-2 ring-accent")}
        />
      ) : (
        <span className="inline-flex h-32 w-52 animate-pulse rounded-lg bg-muted" />
      )}
    </NodeViewWrapper>
  );
}
