import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";
import { loadNote } from "@/lib/note-store";
import { NoteEditor } from "@/components/notes/note-editor";

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export async function generateMetadata({ params }: PageProps<"/notes/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("notes").select("title").eq("id", id).maybeSingle();
  return { title: data?.title ?? "Notes" };
}

export default async function NotePage({ params }: PageProps<"/notes/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await requireUser();
  const note = await loadNote(supabase, id);
  if (!note) notFound();
  return <NoteEditor key={note.id} note={note} />;
}
