// supabase.mjs — upserts a lesson into the `stories` table.
// Same behavior as story-import/import-story.mjs: re-uploading the same slug
// UPDATES the existing row.
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE,
  { auth: { persistSession: false } }
);

import { lessonIdFromNumber } from "./story-registry.mjs";

export async function uploadLesson(data) {
  const s = data.story;
  const lesson_number = s.lesson_number ?? null;
  const lesson_id = s.lesson_id ?? (lesson_number != null ? lessonIdFromNumber(lesson_number) : null);

  const row = {
    slug: s.slug,
    title: s.title,
    description: s.description ?? "",
    status: s.status ?? "published",
    lesson_type: s.lesson_type,
    topic: s.topic ?? null,
    lesson_number,
    lesson_id,
    story_data: {
      nodes: data.nodes,
      edges: data.edges,
      ...(data.hints?.length ? { hints: data.hints } : {}),
    },
  };

  const { data: result, error } = await supabase
    .from("stories")
    .upsert(row, { onConflict: "slug" })
    .select("id, slug, title")
    .single();

  if (error) throw new Error(`Supabase upsert failed: ${error.message}`);
  return result;
}

export async function lessonExists(slug) {
  const { data, error } = await supabase
    .from("stories")
    .select("slug, title, status")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Supabase lookup failed: ${error.message}`);
  return data; // null if not found
}

/** Next lesson_number when story-registry.json is unavailable (cloud deploy). */
export async function nextLessonNumberFromSupabase() {
  const { data, error } = await supabase
    .from("stories")
    .select("lesson_number")
    .not("lesson_number", "is", null)
    .order("lesson_number", { ascending: false })
    .limit(1);

  if (error) throw new Error(`Supabase lesson_number lookup failed: ${error.message}`);
  const max = data?.[0]?.lesson_number;
  return typeof max === "number" && !Number.isNaN(max) ? max + 1 : 1;
}
