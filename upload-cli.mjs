#!/usr/bin/env node
// upload-cli.mjs — upload a lesson JSON (Lawmee importer or direct Supabase).
// Usage: node upload-cli.mjs <path-to-lesson.json>
import fs from "node:fs";
import path from "node:path";
import "dotenv/config";
import { lessonExists } from "./supabase.mjs";
import { uploadViaLawmeeImport } from "./lawmee-import.mjs";
import { uploadViaSupabase } from "./upload-supabase.mjs";
import { lawmeeImportAvailable, uploadBackend } from "./cloud-config.mjs";

const jsonPath = process.argv[2];
if (!jsonPath) {
  console.error(JSON.stringify({ ok: false, error: "Usage: node upload-cli.mjs <lesson.json>" }));
  process.exit(1);
}

const abs = path.resolve(jsonPath);
if (!fs.existsSync(abs)) {
  console.error(JSON.stringify({ ok: false, error: `File not found: ${abs}` }));
  process.exit(1);
}

try {
  const lesson = JSON.parse(fs.readFileSync(abs, "utf8"));
  const slug = lesson?.story?.slug;
  if (!slug) {
    console.error(JSON.stringify({ ok: false, error: "Lesson JSON missing story.slug" }));
    process.exit(1);
  }

  const existing = await lessonExists(slug);
  const backend = uploadBackend();
  const useSupabase = backend === "supabase" || !lawmeeImportAvailable();

  const result = useSupabase
    ? await uploadViaSupabase(lesson)
    : await uploadViaLawmeeImport(lesson);

  console.log(
    JSON.stringify({
      ok: true,
      action: existing ? "updated" : "created",
      slug: result.slug,
      title: result.title,
      lesson_number: result.lesson_number ?? null,
      lesson_id: result.lesson_id ?? null,
      seedPath: result.seedPath ?? null,
      via: result.via,
    }),
  );
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
}
