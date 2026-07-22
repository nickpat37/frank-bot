// guidelines.mjs — load FRANK / Lawmee story authoring guide for generation prompts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_GUIDE = path.join(ROOT, "CLAUDE.md");

const QUIZ_APPENDIX = `
## Quiz lessons (lesson_type "quiz")

When generating a QUIZ (not a branching story), use these rules instead of story edge rules:
- 5-10 questions; all nodes type "question"; first has is_start: true
- Fields per question: correct_answer ("left"/"right"), left_label, right_label
- Edges: single chain q1 -> q2 -> ..., direction always "both"
- Vary correct_answer sides across questions
- JSON shape: { "story": {...}, "nodes": [...], "edges": [...], "hints": [...] }
`;

const STORY_NARRATIVE_APPENDIX = `
## FRANK bot — Phase 1 narrative (stories only)

Three agents, two phases:
- Agent 1 (Legal architect): decision structure only — both choices defensible, trade-offs not obvious.
- Agent 2 (Writer): full card copy from structure — Neil Gaiman register, ≤250 chars per body (target 200–240).
- Agent 3 (Translator): JSON only after approval — verbatim bodies and labels, no rewrites.

Neither choice should read as obviously wrong. Vary which side leads to the better outcome.
Do NOT mention left/right in the readable outline. Include ---SIDE_MAP--- internally for JSON phase.

Hints (JSON phase): one per decision node (start + normal); never mention left/right; no em dashes.
`;

const STORY_JSON_APPENDIX = `
## FRANK bot — Phase 2 JSON extras (stories)

Agent 3 — translate only. Copy approved card bodies and edge labels character-for-character.

Metadata — include when possible:
- story.lesson_number (integer, e.g. 10)
- story.lesson_id (e.g. "L10", zero-padded)
- story.cover_image_number: 0, story.cover_image_id: "L10-I00", story.cover_image_url (Image00 — carousel only)

Per node — numbered image library format (preferred):
- image_number: 1, 2, 3… (never 0 on nodes)
- image_id (e.g. "L10-I01", "L10-I02" — cards start at I01)
- image_url: "../Image library/Lesson#10_{slug}/Lesson#10_Image01.png"

Legacy fallback still valid: "./images/{node_key}.png"

Flip cards (optional): image_number_back, image_id_back, image_url_back on the same node.

Stories: body ≤250 chars (target 200–240); edge labels ≤10 words; vary better-outcome sides per ---SIDE_MAP---.
Hints: one per decision node; no left/right in hint text; no em dashes.
`;

let cachedGuide = null;
let cachedGuidePath = null;

export function loadStoryGuide() {
  const guidePath = process.env.STORY_GUIDE_PATH ?? DEFAULT_GUIDE;
  if (!fs.existsSync(guidePath)) {
    throw new Error(`Story guide not found: ${guidePath}`);
  }
  if (!cachedGuide || cachedGuidePath !== guidePath || process.env.NODE_ENV === "development") {
    cachedGuide = fs.readFileSync(guidePath, "utf8");
    cachedGuidePath = guidePath;
  }
  return cachedGuide;
}

export function systemPromptFor(lessonType) {
  const guide = loadStoryGuide();
  if (lessonType === "quiz") return guide + QUIZ_APPENDIX;
  return guide + STORY_NARRATIVE_APPENDIX + STORY_JSON_APPENDIX;
}
