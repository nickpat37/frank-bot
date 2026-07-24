// story-registry.mjs — read Lawmee story-registry.json (single source of truth for lesson IDs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_REGISTRY = path.join(ROOT, "seed", "story-registry.json");

function resolveRegistryPath() {
  const configured = process.env.STORY_REGISTRY_PATH?.trim();
  if (configured) return configured;
  if (fs.existsSync(BUNDLED_REGISTRY)) return BUNDLED_REGISTRY;
  return "";
}

const DEFAULT_REGISTRY = resolveRegistryPath();

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function lessonIdFromNumber(lessonNumber) {
  return `L${pad2(lessonNumber)}`;
}

export const COVER_IMAGE_NUMBER = 0;

export function imageIdFromNumbers(lessonNumber, imageNumber) {
  return `${lessonIdFromNumber(lessonNumber)}-I${pad2(imageNumber)}`;
}

/** Image folder name per registry naming: Lesson#09_my-slug */
export function imageFolderName(lessonNumber, slug) {
  return `Lesson#${pad2(lessonNumber)}_${slug}`;
}

/** Cover is always image_number 0 → L{NN}-I00 */
export function coverImageId(lessonNumber) {
  return imageIdFromNumbers(lessonNumber, COVER_IMAGE_NUMBER);
}

/** Relative path for carousel cover (image_number 0). */
export function coverImageLibraryPath(lessonNumber, slug) {
  return imageLibraryPath(lessonNumber, slug, COVER_IMAGE_NUMBER);
}

/** Relative path segment used in seed JSON image_url */
export function imageLibraryPath(lessonNumber, slug, imageNumber) {
  const folder = imageFolderName(lessonNumber, slug);
  const nn = pad2(lessonNumber);
  const ii = pad2(imageNumber);
  return `../Image library/${folder}/Lesson#${nn}_Image${ii}.png`;
}

export function loadStoryRegistry(registryPath = DEFAULT_REGISTRY) {
  if (!registryPath || !fs.existsSync(registryPath)) {
    return { stories: [], path: null };
  }
  const data = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  return { ...data, path: registryPath };
}

export function lookupBySlug(slug, registry = loadStoryRegistry()) {
  return registry.stories?.find((s) => s.slug === slug) ?? null;
}

export function nextLessonNumber(registry = loadStoryRegistry()) {
  const nums = (registry.stories ?? [])
    .map((s) => s.lesson_number)
    .filter((n) => typeof n === "number" && !Number.isNaN(n));
  return nums.length ? Math.max(...nums) + 1 : 1;
}

export function reservedSlugs(registry = loadStoryRegistry()) {
  return (registry.stories ?? []).map((s) => s.slug);
}

/** Context block injected into JSON generation prompts. */
export function registryContextForGeneration({ slug } = {}) {
  const registry = loadStoryRegistry();
  if (!registry.path) return null;

  const lines = [
    `Story registry: ${registry.path}`,
    `Do NOT reuse these slugs: ${reservedSlugs(registry).join(", ")}`,
  ];

  if (slug) {
    const row = lookupBySlug(slug, registry);
    if (row) {
      lines.push(
        `Slug "${slug}" is already registered as ${row.lesson_id} (lesson_number ${row.lesson_number}).`,
        "Use those IDs if updating; pick a new slug for a new lesson.",
      );
    } else {
      const next = nextLessonNumber(registry);
      lines.push(
        `New slug "${slug}": use lesson_number ${next}, lesson_id ${lessonIdFromNumber(next)}.`,
        `Image folder: Image library/${imageFolderName(next, slug)}/`,
        `Cover: ${coverImageLibraryPath(next, slug)} (L${pad2(next)}-I00, Image00)`,
        `Card image_url pattern: ${imageLibraryPath(next, slug, 1)} (increment from Image01 per node)`,
        "After publish, add this story to story-registry.json.",
      );
    }
  } else {
    const next = nextLessonNumber(registry);
    lines.push(
      `Next available lesson_number: ${next} (${lessonIdFromNumber(next)}).`,
      "Cover (all stories): image_number 0 / L{NN}-I00 / Lesson#{NN}_Image00.png on story object.",
      "Cards: image_number from 1, image_id L{NN}-I01+, Image library paths per STORY_GUIDE_PATH.",
      "After publish, add entry to story-registry.json.",
    );
  }

  return lines.join("\n");
}

export function registryHintForSlug(slug) {
  const registry = loadStoryRegistry();
  if (!registry.path) return null;
  const existing = lookupBySlug(slug, registry);
  if (existing) {
    return `Registry: ${existing.lesson_id} (lesson #${existing.lesson_number}) — "${existing.title}"`;
  }
  const next = nextLessonNumber(registry);
  return `Registry: next ID is ${lessonIdFromNumber(next)} (lesson_number ${next}). Add to story-registry.json after publish.`;
}
