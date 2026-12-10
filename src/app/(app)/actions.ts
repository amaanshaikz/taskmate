"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import * as data from "@/lib/data";
import { findModel } from "@/lib/ai/models";
import { ATTACHMENT_BUCKET, type Attachment } from "@/lib/attachments";
import { CATEGORY_COLORS, PRIORITIES, REPEATS, STATUSES } from "@/lib/types";

// Server actions used by the pages for manual edits (actor = "user").

type ActionResult = { ok: true } | { ok: false; error: string };

async function sb() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  return { client, user };
}

function done(): ActionResult {
  revalidatePath("/", "layout");
  return { ok: true };
}

async function attempt(fn: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await fn();
    return done();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong" };
  }
}

const TaskInput = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().max(5000).nullable().optional(),
  due_at: z.string().datetime({ offset: true }).nullable().optional(),
  all_day: z.boolean().optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(STATUSES).optional(),
  repeat: z.enum(REPEATS).optional(),
  repeat_days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  category_id: z.string().uuid().nullable().optional(),
  parent_id: z.string().uuid().nullable().optional(),
});

export async function createTaskAction(input: z.input<typeof TaskInput>): Promise<ActionResult> {
  const { client } = await sb();
  const parsed = TaskInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the task details" };
  return attempt(() => data.createTask(client, parsed.data, "user"));
}

export async function updateTaskAction(
  id: string,
  input: Partial<z.input<typeof TaskInput>>,
): Promise<ActionResult> {
  const { client } = await sb();
  const parsed = TaskInput.partial().safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the task details" };
  return attempt(() => data.updateTask(client, id, parsed.data, "user"));
}

export async function setTaskDoneAction(id: string, isDone: boolean): Promise<ActionResult> {
  const { client } = await sb();
  return attempt(() => data.setTaskDone(client, id, isDone, "user"));
}

export async function deleteTaskAction(id: string): Promise<ActionResult> {
  const { client } = await sb();
  return attempt(() => data.deleteTask(client, id, "user"));
}

const CategoryInput = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.enum(Object.keys(CATEGORY_COLORS) as [string, ...string[]]).optional(),
});

export async function createCategoryAction(input: z.input<typeof CategoryInput>): Promise<ActionResult> {
  const { client } = await sb();
  const parsed = CategoryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Category name is required" };
  return attempt(() => data.createCategory(client, parsed.data, "user"));
}

export async function updateCategoryAction(
  id: string,
  input: Partial<z.input<typeof CategoryInput>>,
): Promise<ActionResult> {
  const { client } = await sb();
  const parsed = CategoryInput.partial().safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid category" };
  return attempt(() => data.updateCategory(client, id, parsed.data, "user"));
}

export async function deleteCategoryAction(id: string): Promise<ActionResult> {
  const { client } = await sb();
  return attempt(() => data.deleteCategory(client, id, "user"));
}

export async function undoAction(activityId: string): Promise<ActionResult> {
  const { client } = await sb();
  return attempt(() => data.undoActivity(client, activityId));
}

export async function updateSettingsAction(input: {
  default_model?: string;
  auto_approve?: boolean;
}): Promise<ActionResult> {
  const { client, user } = await sb();
  const patch: Record<string, unknown> = {};
  if (input.default_model) patch.default_model = findModel(input.default_model).key;
  if (typeof input.auto_approve === "boolean") patch.auto_approve = input.auto_approve;
  return attempt(async () => {
    const { error } = await client.from("profiles").update(patch).eq("id", user.id);
    if (error) throw new Error(error.message);
  });
}

export async function deleteConversationAction(id: string): Promise<ActionResult> {
  const { client } = await sb();
  return attempt(async () => {
    // Remove the chat's attached files too.
    const { data: rows } = await client.from("messages").select("content").eq("conversation_id", id).eq("role", "user");
    const paths = (rows ?? []).flatMap((r) => ((r.content as { attachments?: Attachment[] }).attachments ?? []).map((a) => a.path));
    if (paths.length) await client.storage.from(ATTACHMENT_BUCKET).remove(paths);
    const { error } = await client.from("conversations").delete().eq("id", id);
    if (error) throw new Error(error.message);
  });
}

export async function signOutAction() {
  const { client } = await sb();
  await client.auth.signOut();
  redirect("/login");
}
