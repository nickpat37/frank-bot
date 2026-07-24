// upload-supabase.mjs — upload lessons directly to Supabase (no Lawmee story-import required).
import { prepareLessonForImport } from "./lawmee-import.mjs";
import { uploadLesson, lessonExists, nextLessonNumberFromSupabase } from "./supabase.mjs";

/** Assign lesson_number from Supabase when registry file is unavailable. */
async function ensureLessonIds(lesson) {
  const data = prepareLessonForImport(lesson);
  const story = data.story;

  if (story.lesson_number == null) {
    story.lesson_number = await nextLessonNumberFromSupabase();
    story.lesson_id = `L${String(story.lesson_number).padStart(2, "0")}`;
  }

  return data;
}

export async function uploadViaSupabase(lesson) {
  const prepared = await ensureLessonIds(lesson);
  const slug = prepared.story.slug;
  const existing = await lessonExists(slug);
  const result = await uploadLesson(prepared);

  return {
    action: existing ? "updated" : "created",
    slug: result.slug,
    title: result.title,
    lesson_number: prepared.story.lesson_number ?? null,
    lesson_id: prepared.story.lesson_id ?? null,
    via: "supabase (direct)",
  };
}
