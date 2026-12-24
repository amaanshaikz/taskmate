"use client";

import { useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  frameFirst,
  parseStored,
  toFlowEdge,
  toFlowNode,
  toStored,
  type BoardEdge,
  type BoardNode,
  type StoredEdge,
  type StoredNode,
} from "@/lib/board";
import { useAutosave } from "@/components/use-autosave";
import { saveBoardAction } from "@/app/(app)/plan/actions";

type Content = { nodes: StoredNode[]; edges: StoredEdge[] };

/** Autosave for a Plan board (see useAutosave for how conflicts are handled). */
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
  onRemote: (content: Content) => void;
}) {
  const body = useMemo(() => JSON.stringify(toStored(nodes, edges)), [nodes, edges]);
  return useAutosave<Content>({
    version,
    body,
    save: (v, b) => saveBoardAction(boardId, v, JSON.parse(b)),
    fetchLatest: async () => {
      const { data } = await createClient().from("boards").select("version,nodes,edges").eq("id", boardId).maybeSingle();
      return data ? { version: data.version as number, content: parseStored(data.nodes, data.edges) } : null;
    },
    apply: (content) => {
      onRemote(content);
      // Exactly what the editor will show once it loads this content.
      return JSON.stringify(toStored(frameFirst(content.nodes.map(toFlowNode)), content.edges.map(toFlowEdge)));
    },
  });
}
