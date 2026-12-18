"use client";

import { createContext, useContext } from "react";
import type { Category, Task } from "@/lib/types";

/** What the board's items need from the editor around them. */
export type BoardApi = {
  /** The item or arrow whose text is being typed in, if any. */
  editingId: string | null;
  startEditing: (id: string) => void;
  commitText: (id: string, text: string) => void;
  commitLabel: (edgeId: string, label: string) => void;
  /** Saves an undo step; call before a change. */
  snapshot: () => void;
  /** Re-checks which items sit inside which frame (after a resize). */
  regroupAll: () => void;
  tasks: Map<string, Task>;
  categories: Map<string, Category>;
  toggleTask: (task: Task) => void;
  openTask: (task: Task) => void;
};

export const BoardContext = createContext<BoardApi | null>(null);

export function useBoard() {
  const ctx = useContext(BoardContext);
  if (!ctx) throw new Error("useBoard must be used inside the board editor");
  return ctx;
}
