"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  frameFirst,
  parseStored,
  toFlowEdge,
  toFlowNode,
  toStored,
  type BoardEdge, type BoardNode, type StoredEdge, type StoredNode } from "@/lib/board";
import { saveBoardAction } from "@/app/(app)/plan/actions";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "offline" }
  | { kind: "conflict" }
  | { kind: "error"; message: string; gone?: boolean };

const DEBOUNCE_MS = 800;
const RETRY_MS = 5000;

/**
 * Autosaves the board a moment after edits stop, and when the tab is hidden or closed.
 * Each save names the version it started from; if another device saved in between,
 * nothing is overwritten and the editor is told there is a conflict.
 * When the tab comes back into focus with nothing unsaved, newer changes are loaded.
 */
export function useBoardSave({
  boardId,
  version,
  nodes,
  edges,
  onRemote,
}: {
  boardId: string;
  version: number;
  nodes: BoardNode[];
  edges: BoardEdge[];
  onRemote: (content: { nodes: StoredNode[]; edges: StoredEdge[] }) => void;
}) {
  const serialized = useMemo(() => JSON.stringify(toStored(nodes, edges)), [nodes, edges]);
  const [saved, setSaved] = useState(serialized);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const savedRef = useRef(serialized);
  const latestRef = useRef(serialized);
  const versionRef = useRef(version);
  const inFlight = useRef(false);
  const blocked = useRef(false); // conflict or deleted: stop autosaving until resolved
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRemoteRef = useRef(onRemote);
  const flushRef = useRef<(force?: boolean) => Promise<void>>(async () => {});

  useEffect(() => {
    latestRef.current = serialized;
    onRemoteRef.current = onRemote;
  });

  const markSaved = useCallback((body: string, v: number) => {
    savedRef.current = body;
    versionRef.current = v;
    setSaved(body);
  }, []);

  const flush = useCallback(
    async (force = false): Promise<void> => {
      if (inFlight.current || (blocked.current && !force)) return;
      const body = latestRef.current;
      if (body === savedRef.current && !force) return;
      inFlight.current = true;
      setState({ kind: "saving" });
      let again = false;
      try {
        const res = await saveBoardAction(boardId, force ? null : versionRef.current, JSON.parse(body));
        if (res.ok) {
          blocked.current = false;
          markSaved(body, res.version);
          setState({ kind: "idle" });
          again = latestRef.current !== body;
        } else if (res.conflict) {
          blocked.current = true;
          setState({ kind: "conflict" });
        } else {
          if (res.gone) blocked.current = true;
          setState({ kind: "error", message: res.error, gone: res.gone });
        }
      } catch {
        // Network trouble: keep the edits and try again shortly.
        setState({ kind: "offline" });
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => void flushRef.current(), RETRY_MS);
      } finally {
        inFlight.current = false;
      }
      if (again) void flushRef.current();
    },
    [boardId, markSaved],
  );

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  // Save a moment after the last edit.
  useEffect(() => {
    if (serialized === savedRef.current) return;
    const t = setTimeout(() => void flush(), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [serialized, flush]);

  // Pull in newer changes made on another device, when there's nothing unsaved here.
  // With force, load the latest version even over unsaved edits ("Load latest").
  const load = useCallback(
    async (force: boolean) => {
      const idle = () => !inFlight.current && !blocked.current && latestRef.current === savedRef.current;
      if (!force && !idle()) return;
      const { data } = await createClient()
        .from("boards")
        .select("version,nodes,edges")
        .eq("id", boardId)
        .maybeSingle();
      if (!data) return;
      if (!force && ((data.version as number) <= versionRef.current || !idle())) return;
      const content = parseStored(data.nodes, data.edges);
      // Exactly what the editor will show once it loads this content.
      const body = JSON.stringify(
        toStored(frameFirst(content.nodes.map(toFlowNode)), content.edges.map(toFlowEdge)),
      );
      onRemoteRef.current(content);
      latestRef.current = body;
      markSaved(body, data.version as number);
      if (force) {
        blocked.current = false;
        setState({ kind: "idle" });
      }
    },
    [boardId, markSaved],
  );
  const checkRemote = useCallback(() => load(false), [load]);

  useEffect(() => {
    // Also runs when the page is shown again from Next's in-memory cache (going back
    // to a board), which would otherwise show the copy from before you left.
    const shown = setTimeout(() => void checkRemote(), 0);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush();
      else void checkRemote();
    };
    const onFocus = () => void checkRemote();
    const onOnline = () => void flush();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (latestRef.current !== savedRef.current) {
        void flush();
        e.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      clearTimeout(shown);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      void flush(); // leaving the page: save what's left
    };
  }, [flush, checkRemote]);

  /** Saves now and waits for it (before leaving for the chat, which reads the saved board). */
  const flushNow = useCallback(async () => {
    const wait = () => new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 100 && inFlight.current; i++) await wait();
    await flush();
    for (let i = 0; i < 100 && inFlight.current; i++) await wait();
  }, [flush]);

  return {
    state,
    flushNow,
    dirty: serialized !== saved,
    /** Overwrite the newer version with what's on this screen. */
    keepMine: () => void flush(true),
    /** Replace what's on this screen with the newest saved version. */
    loadLatest: () => void load(true),
    /** Try the last failed save again (still refusing to overwrite newer changes). */
    retry: () => {
      blocked.current = false;
      void flush();
    },
  };
}
