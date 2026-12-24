"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "offline" }
  | { kind: "conflict" }
  | { kind: "error"; message: string; gone?: boolean };

export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; conflict: true }
  | { ok: false; conflict?: false; error: string; gone?: boolean };

const DEBOUNCE_MS = 800;
const RETRY_MS = 5000;

/**
 * Autosaves a board or note a moment after edits stop, and when the tab is hidden or closed.
 * Each save names the version it started from; if another device saved in between,
 * nothing is overwritten and the editor is told there is a conflict.
 * When the tab comes back into focus with nothing unsaved, newer changes are loaded.
 */
export function useAutosave<T>({
  version,
  body: serialized,
  save,
  fetchLatest,
  apply,
}: {
  version: number;
  /** Everything to save, as one string. */
  body: string;
  /** Saves `body` over `version`; a null version overwrites whatever is there. */
  save: (version: number | null, body: string) => Promise<SaveResult>;
  fetchLatest: () => Promise<{ version: number; content: T } | null>;
  /** Shows newer content in the editor, and returns the body it will have then. */
  apply: (content: T) => string;
}) {
  const [saved, setSaved] = useState(serialized);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const savedRef = useRef(serialized);
  const latestRef = useRef(serialized);
  const versionRef = useRef(version);
  const inFlight = useRef(false);
  const blocked = useRef(false); // conflict or deleted: stop autosaving until resolved
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const io = useRef({ save, fetchLatest, apply });
  const flushRef = useRef<(force?: boolean) => Promise<void>>(async () => {});

  useEffect(() => {
    latestRef.current = serialized;
    io.current = { save, fetchLatest, apply };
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
        const res = await io.current.save(force ? null : versionRef.current, body);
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
    [markSaved],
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
      const latest = await io.current.fetchLatest();
      if (!latest) return;
      if (!force && (latest.version <= versionRef.current || !idle())) return;
      const body = io.current.apply(latest.content);
      latestRef.current = body;
      markSaved(body, latest.version);
      if (force) {
        blocked.current = false;
        setState({ kind: "idle" });
      }
    },
    [markSaved],
  );
  const checkRemote = useCallback(() => load(false), [load]);

  useEffect(() => {
    // Also runs when the page is shown again from Next's in-memory cache (going back
    // to a board or note), which would otherwise show the copy from before you left.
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

  /** Saves now and waits for it (before leaving for the chat, which reads the saved copy). */
  const flushNow = useCallback(async () => {
    const wait = () => new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 100 && inFlight.current; i++) await wait();
    await flush();
    for (let i = 0; i < 100 && inFlight.current; i++) await wait();
  }, [flush]);

  return {
    state,
    flushNow,
    /** Loads a newer saved version now, if there is one and nothing here is unsaved. */
    checkRemote,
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
