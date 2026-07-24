// lawmee-import.mjs — copy lesson JSON to Lawmee seed/ and run import-story.mjs
// (uploads images to Supabase Storage + upserts stories with public URLs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import {
  lookupBySlug,
  loadStoryRegistry,
  nextLessonNumber,
  lessonIdFromNumber,
  imageIdFromNumbers,
  imageLibraryPath,
  coverImageLibraryPath,
} from "./story-registry.mjs";

export function getLawmeeStoryImportDir() {
  const dir = process.env.LAWMEE_STORY_IMPORT_DIR?.trim();
  if (!dir) {
    throw new Error(
      "LAWMEE_STORY_IMPORT_DIR is not set. For cloud deploy, use UPLOAD_BACKEND=supabase instead.",
    );
  }
  const importer = path.join(dir, "import-story.mjs");
  if (!fs.existsSync(importer)) {
    throw new Error(
      `Lawmee story-import not found at ${dir}. Set LAWMEE_STORY_IMPORT_DIR or use UPLOAD_BACKEND=supabase.`,
    );
  }
  return dir;
}

function needsImagePathRewrite(url) {
  if (!url || typeof url !== "string") return false;
  if (url.startsWith("http://") || url.startsWith("https://")) return false;
  return (
    url.startsWith("./images/") ||
    url.startsWith("images/") ||
    !url.includes("Image library")
  );
}

/** Assign lesson/image IDs and rewrite legacy ./images/ paths for seed-relative import. */
export function prepareLessonForImport(lesson) {
  const data = JSON.parse(JSON.stringify(lesson));
  const story = data.story;
  if (!story?.slug) throw new Error("Lesson JSON missing story.slug");

  const registry = loadStoryRegistry();
  const regRow = lookupBySlug(story.slug, registry);

  if (regRow) {
    story.lesson_number ??= regRow.lesson_number;
    story.lesson_id ??= regRow.lesson_id;
  } else if (story.lesson_number == null && registry.path) {
    story.lesson_number = nextLessonNumber(registry);
    story.lesson_id = lessonIdFromNumber(story.lesson_number);
  } else if (story.lesson_number != null && !story.lesson_id) {
    story.lesson_id = lessonIdFromNumber(story.lesson_number);
  }

  const lessonNumber = story.lesson_number;
  if (lessonNumber == null) return data;

  story.cover_image_number ??= 0;
  story.cover_image_id ??= imageIdFromNumbers(lessonNumber, 0);
  if (needsImagePathRewrite(story.cover_image_url) || !story.cover_image_url) {
    story.cover_image_url = coverImageLibraryPath(lessonNumber, story.slug);
  }

  let nextImageNum = 0;
  for (const node of data.nodes ?? []) {
    if (typeof node.image_number !== "number") {
      nextImageNum += 1;
      node.image_number = nextImageNum;
    } else {
      if (node.image_number === 0) {
        throw new Error(
          `Node "${node.key}": image_number 0 is reserved for cover (L{NN}-I00 on story object). Cards start at 1.`,
        );
      }
      nextImageNum = Math.max(nextImageNum, node.image_number);
    }

    if (!node.image_id) {
      node.image_id = imageIdFromNumbers(lessonNumber, node.image_number);
    }
    if (needsImagePathRewrite(node.image_url)) {
      node.image_url = imageLibraryPath(lessonNumber, story.slug, node.image_number);
    }

    if (node.image_number_back != null) {
      if (!node.image_id_back) {
        node.image_id_back = imageIdFromNumbers(lessonNumber, node.image_number_back);
      }
      if (needsImagePathRewrite(node.image_url_back)) {
        node.image_url_back = imageLibraryPath(
          lessonNumber,
          story.slug,
          node.image_number_back,
        );
      }
    }
  }

  return data;
}

export async function copyLessonToSeed(lesson, importDir = getLawmeeStoryImportDir()) {
  const slug = lesson.story.slug;
  const seedDir = path.join(importDir, "seed");
  await fsPromises.mkdir(seedDir, { recursive: true });
  const seedPath = path.join(seedDir, `${slug}.json`);
  await fsPromises.writeFile(
    seedPath,
    `${JSON.stringify(lesson, null, 2)}\n`,
    "utf8",
  );
  return seedPath;
}

function loadLawmeeEnv(importDir) {
  const envPath = path.join(importDir, ".env");
  const env = { ...process.env };
  if (!fs.existsSync(envPath)) return env;

  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

export function runImportStory(seedPath, importDir = getLawmeeStoryImportDir()) {
  const timeoutMs = Number(process.env.LAWMEE_IMPORT_TIMEOUT_MS ?? 120_000);
  const bucket = process.env.LAWMEE_IMPORT_BUCKET ?? "story-assets";
  const isPublic = process.env.LAWMEE_IMPORT_PUBLIC !== "0";

  const args = ["import-story.mjs", seedPath, "--bucket", bucket];
  if (isPublic) args.push("--public");

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: importDir,
      env: loadLawmeeEnv(importDir),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`import-story.mjs timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        reject(new Error(`import-story.mjs failed: ${detail}`));
        return;
      }
      if (!stdout.includes("Import complete")) {
        reject(
          new Error(
            `import-story.mjs exited 0 but success marker missing.\n${stdout.slice(-500)}`,
          ),
        );
        return;
      }
      resolve({ stdout, stderr, seedPath });
    });
  });
}

/** Full Option B flow: prepare → copy to seed/ → run Lawmee importer. */
export async function uploadViaLawmeeImport(lesson) {
  const importDir = getLawmeeStoryImportDir();
  const prepared = prepareLessonForImport(lesson);
  const seedPath = await copyLessonToSeed(prepared, importDir);
  await runImportStory(seedPath, importDir);

  return {
    slug: prepared.story.slug,
    title: prepared.story.title ?? prepared.story.slug,
    seedPath,
    lesson_number: prepared.story.lesson_number ?? null,
    lesson_id: prepared.story.lesson_id ?? null,
  };
}
