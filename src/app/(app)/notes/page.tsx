import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { listNotes } from "@/lib/note-store";
import type { NoteSummary } from "@/lib/note";
import { NotesList } from "./notes-list";

export const metadata: Metadata = { title: "Notes" };

// Needs the signed-in user, so navigations may wait on that check.
export const instant = false;

export default async function NotesPage() {
  const { supabase } = await requireUser();
  let notes: NoteSummary[] = [];
  let problem: string | null = null;
  try {
    notes = await listNotes(supabase, 300);
  } catch (e) {
    problem = (e as Error).message; // says so when migration 007 hasn't been run
  }
  return <NotesList notes={notes} problem={problem} />;
}
