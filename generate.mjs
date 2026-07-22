// generate.mjs — FRANK story generation via Claude Code (default) or Anthropic API (fallback).
// V3.0: Agent 1 (legal architect) → Agent 2 (writer) → Agent 3 (JSON translator).
import Anthropic from "@anthropic-ai/sdk";
import { buildClaudeEnv, runClaude, truthy, isClaudeAuthError } from "./claude-runner.mjs";
import { systemPromptFor } from "./guidelines.mjs";
import { registryContextForGeneration, nextLessonNumber, loadStoryRegistry, lessonIdFromNumber, imageLibraryPath, coverImageLibraryPath } from "./story-registry.mjs";
import { MAX_BODY, TARGET_BODY_MIN, TARGET_BODY_MAX, MAX_EDGE_LABEL_WORDS } from "./validate.mjs";

const BACKEND = process.env.GENERATION_BACKEND ?? "claude-code"; // claude-code | api
const PRIMARY_MODEL = process.env.GENERATION_MODEL ?? process.env.ANTHROPIC_MODEL ?? "claude-opus-4-8";
const JSON_MODEL = process.env.GENERATION_JSON_MODEL ?? process.env.ANTHROPIC_JSON_MODEL ?? "sonnet";
const REVISE_MODEL = process.env.GENERATION_REVISE_MODEL ?? process.env.ANTHROPIC_REVISE_MODEL ?? "sonnet";
const FIX_MODEL = process.env.GENERATION_FIX_MODEL ?? process.env.ANTHROPIC_FIX_MODEL ?? "sonnet";
const TIMEOUT_MS = Number(process.env.GENERATION_TIMEOUT_MS ?? 300_000);

const anthropic = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;

const OLLAMA_MODEL = process.env.GENERATION_OLLAMA_MODEL ?? "gemma4:latest";
const OLLAMA_URL = process.env.GENERATION_OLLAMA_URL ?? "http://localhost:11434";
const OLLAMA_FALLBACK = process.env.GENERATION_OLLAMA_FALLBACK !== "0";

function generationEnv({ useOllama = false } = {}) {
  return buildClaudeEnv({
    useOllama: useOllama || truthy(process.env.GENERATION_USE_OLLAMA),
    ollamaUrl: OLLAMA_URL,
    ollamaModel: OLLAMA_MODEL,
    gatewayUrl: process.env.GENERATION_GATEWAY_URL?.trim() || undefined,
  });
}

function ollamaFallbackModel() {
  return OLLAMA_MODEL;
}

function generationModel({ forFix = false, forRevise = false, forJson = false, useOllama = false } = {}) {
  if (useOllama || truthy(process.env.GENERATION_USE_OLLAMA)) {
    return OLLAMA_MODEL;
  }
  if (forFix) return FIX_MODEL;
  if (forRevise) return REVISE_MODEL;
  if (forJson) return JSON_MODEL;
  return PRIMARY_MODEL;
}

async function promptClaude(userPrompt, { forFix = false, forRevise = false, forJson = false, lessonType = "story", signal } = {}) {
  const model = generationModel({ forFix, forRevise, forJson });
  const opts = {
    model,
    env: generationEnv(),
    timeoutMs: TIMEOUT_MS,
    systemPrompt: systemPromptFor(lessonType),
    signal,
  };

  if (truthy(process.env.GENERATION_USE_OLLAMA)) {
    return runClaude(userPrompt, opts);
  }

  try {
    return await runClaude(userPrompt, opts);
  } catch (err) {
    if (!OLLAMA_FALLBACK || !isClaudeAuthError(err) || signal?.aborted) throw err;
    console.warn(
      `[generate] Claude auth failed (${model}) — falling back to Ollama (${OLLAMA_MODEL}). ` +
      "Run: claude logout && claude login",
    );
    return runClaude(userPrompt, {
      ...opts,
      model: ollamaFallbackModel(),
      env: generationEnv({ useOllama: true }),
    });
  }
}

// ---- Agent 1: Legal architect (Phase 1a — structure only) --------------------
const STRUCTURE_SPEC = `
You are Agent 1 — Legal architect. Phase 1a only. NO card prose. NO JSON.

Design a branching FRANK story where BOTH choices at every decision node are genuinely defensible.
The legal, logical, moral, and emotional differences between options must NOT be obvious.
One path simply leads to a better legal outcome; the other is still reasonable with a different trade-off.

HARD RULES:
- 8–15 decision nodes on the better-outcome path; 2–4 endings (5 if every node needs two live branches)
- Teach only 1–2 legal concepts
- Each ending illustrates a DIFFERENT consequence or trade-off (not just win/lose)
- Both branches map to real, distinguishable legal consequences
- No slug/topic metadata block, no markdown ## headers

Output EXACTLY this structure:

Phase 1a — Decision Structure: "{Story Title}" ({Topic})

▸ Premise (brief)
{2–3 sentences: scenario, stakes, legal concepts to teach}

▸ Decision nodes
1. {Beat label}
   Trade-off: {e.g. speed vs. protection, relationship vs. formality}
   Left branch: {consequence summary — defensible, not cartoonishly wrong}
   Right branch: {consequence summary — defensible, not cartoonishly wrong}
   Better outcome: {left|right} — {one-line rationale for internal use}

2. {Next beat}
   Trade-off: ...
   Left branch: ...
   Right branch: ...
   Better outcome: left|right — ...

{Repeat for EVERY decision node in story order.}

▸ Endings
🏁 Ending #1 — {title}: {trade-off / legal lesson this path teaches}
🏁 Ending #2 — ...
{Include the best-outcome ending plus alternate trade-off endings. 2–4 total.}

▸ Legal concepts
• {concept 1}
• {concept 2 if needed}

INTERNAL ONLY — after a blank line:
---SIDE_MAP---
{beat label}: left|right
{one line per decision node — which side leads to the better outcome; randomized, roughly even left/right, no 3+ same-side streak}
---END_SIDE_MAP---
`.trim();

// ---- Agent 2: Writer (Phase 1b — full card copy) ----------------------------
const NARRATIVE_WRITER_SPEC = `
You are Agent 2 — Writer. Phase 1b only. NO JSON.

Write the full narrative outline from the approved decision structure below.
Voice: Neil Gaiman register — understatement, small wrongnesses, the setting as quiet witness.
Second person, present tense, beginner audience (benchmark: pickle-in-the-window).

HARD RULES:
- Every card body ≤${MAX_BODY} characters (target ${TARGET_BODY_MIN}–${TARGET_BODY_MAX}) — count every character
- Edge labels ≤${MAX_EDGE_LABEL_WORDS} words — descriptive, enough context for an informed choice
- Neither choice should read as obviously wrong; both must feel reasonable
- Never use em dashes or long dashes in any text (use commas or periods)
- Do NOT mention left/right in the readable outline
- Preserve the decision structure, branches, and endings from Agent 1 exactly

Output EXACTLY this Telegram-friendly structure. No slug/topic metadata. No markdown ## headers.

LINE 1 (title — shown bold in Telegram):
Phase 1 — Narrative Outline: "{Story Title}" ({Topic})

▸ 1. Premise
__{EXACT opening card body — ≤${MAX_BODY} chars. In-scene, sensory, ends with player's question}__

▸ 2. Decision path
{One sentence summarising the better-outcome route — plain text, not italic.}

1. {Beat label from structure}
__{Exact card body — ≤${MAX_BODY} chars}__
   A. {left edge label, ≤${MAX_EDGE_LABEL_WORDS} words} → {outcome or "continues"}
   B. {right edge label, ≤${MAX_EDGE_LABEL_WORDS} words} → [🏁 Ending #N] {title} — {consequence + trade-off}

2. {Next beat}
__{card body}__
   A. ...
   B. ...

{Repeat numbered beats for EVERY decision node. Use A./B. for the two options (not left/right). Show BOTH options on each node.}

▸ 3. Endings
🏁 Ending #1 — {title}
__{Exact ending card body — ≤${MAX_BODY} chars}__
→ "{One memorable legal takeaway}"

{Repeat for every ending from the structure. Each teaches a different trade-off.}

▸ 4. Legal concepts
• {concept 1}
• {concept 2 if needed}

▸ 5. Consequence map
{node label}: left = {brief outcome} | right = {brief outcome}
{one line per decision node — for creator review}

INTERNAL ONLY — copy ---SIDE_MAP--- from the decision structure unchanged:
---SIDE_MAP---
{beat label}: left|right
---END_SIDE_MAP---

Rules:
- Wrap every card body in __double underscores__.
- Beat labels: "1. The tempting branch" — NOT emoji numbers.
- Section titles use the ▸ prefix exactly as shown.
- Count characters on every __card body__ before finishing.
`.trim();

const PHASE2_NARRATIVE_FIDELITY = `
STRICT NARRATIVE FIDELITY — Agent 3 translates only; never rewrites:
- Copy every card body verbatim from the approved outline (__italic text__) — character-for-character, ≤${MAX_BODY} chars each.
- Copy every edge label verbatim from the outline — ≤${MAX_EDGE_LABEL_WORDS} words each.
- Match every decision beat: node titles, bodies, edge labels, and which branch leads to which ending.
- Match every ending card body and title from ▸ 3. Endings exactly — do not invent new endings or merge beats.
- Do not add, remove, or reorder nodes unless the outline already defines them.
- If ---SIDE_MAP--- is present, assign swipe directions so the better-outcome path matches those sides.
- Hints: one per decision node (start + normal); derive from legal concepts; never mention left/right; no em dashes.
- Your job is faithful JSON encoding — not creative rewriting.
`.trim();

function phase2JsonSpec() {
  const registry = loadStoryRegistry();
  const next = registry.path ? nextLessonNumber(registry) : null;
  const lessonId = next != null ? lessonIdFromNumber(next) : "L10";
  const nn = next != null ? String(next).padStart(2, "0") : "10";
  const pathExample = next != null
    ? imageLibraryPath(next, "{slug}", 1)
    : `../Image library/Lesson#10_{slug}/Lesson#10_Image01.png`;
  const coverExample = next != null
    ? coverImageLibraryPath(next, "{slug}")
    : `../Image library/Lesson#10_{slug}/Lesson#10_Image00.png`;

  return `
Phase 2 — Agent 3 — complete lesson JSON only (no markdown, no commentary).

Story metadata (required):
- story.lesson_number: ${next ?? "read from story-registry.json — next available"}
- story.lesson_id: "${lessonId}" (zero-padded, e.g. L01, L10)
- story.cover_image_number: 0 (always — carousel cover only)
- story.cover_image_id: "${lessonId}-I00"
- story.cover_image_url: "${coverExample}" — replace {slug} with story.slug
- story.slug, story.title, story.description, story.topic, story.lesson_type, story.status

Per node (required for Image library format):
- image_number: 1, 2, 3… sequential on nodes (NEVER 0 — that is cover on story object)
- image_id: "${lessonId}-I01", "${lessonId}-I02", … (card images start at I01)
- image_url: "${pathExample}" — replace {slug} with story.slug; increment Image## per node

Path format (use actual lesson_number + slug):
  ../Image library/Lesson#${nn}_{slug}/Lesson#${nn}_Image01.png

Legacy fallback (only if not using Image library): "./images/{node_key}.png"

Flip cards (optional, same node):
- image_number_back, image_id_back, image_url_back (back face uses next image number in sequence)

Stories: vary which side leads to the better outcome (use ---SIDE_MAP--- from outline).
Hints: one per decision node (start + normal); hints must NOT mention left/right; no em dashes.
Edge labels: ≤${MAX_EDGE_LABEL_WORDS} words each, copied verbatim from outline.
`.trim();
}

// ---- Phase 1a: Agent 1 — decision structure ---------------------------------
export async function generateStructure({ idea, topic, signal }) {
  const parts = [
    `Topic: ${topic}`,
    `Story idea: ${idea}`,
    "",
    STRUCTURE_SPEC,
  ];

  if (BACKEND === "api") return generateStructureApi(parts.join("\n"), signal);
  return promptClaude(parts.join("\n"), { lessonType: "story", signal });
}

async function generateStructureApi(prompt, signal) {
  if (!anthropic) throw new Error("GENERATION_BACKEND=api requires ANTHROPIC_API_KEY");
  const msg = await anthropic.messages.create({
    model: PRIMARY_MODEL,
    max_tokens: 4500,
    system: systemPromptFor("story"),
    messages: [{ role: "user", content: prompt }],
  }, { signal });
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
}

// ---- Phase 1b: Agent 2 — narrative outline ----------------------------------
export async function generateNarrativeWriter({ structure, idea, topic, feedback, previousNarrative, signal }) {
  const parts = [
    `Topic: ${topic}`,
    `Story idea: ${idea}`,
    "",
  ];

  if (previousNarrative && feedback) {
    parts.push(
      "Previous outline:",
      previousNarrative,
      "",
      `Revise per this feedback: ${feedback}`,
      "",
      NARRATIVE_WRITER_SPEC,
    );
  } else {
    parts.push(
      "Approved decision structure from Agent 1 (Legal architect):",
      structure,
      "",
      NARRATIVE_WRITER_SPEC,
    );
  }

  if (BACKEND === "api") return generateNarrativeWriterApi(parts.join("\n"), signal, Boolean(previousNarrative && feedback));
  return promptClaude(parts.join("\n"), {
    lessonType: "story",
    signal,
    forRevise: Boolean(previousNarrative && feedback),
  });
}

async function generateNarrativeWriterApi(prompt, signal, forRevise = false) {
  if (!anthropic) throw new Error("GENERATION_BACKEND=api requires ANTHROPIC_API_KEY");
  const msg = await anthropic.messages.create({
    model: forRevise ? REVISE_MODEL : PRIMARY_MODEL,
    max_tokens: 6000,
    system: systemPromptFor("story"),
    messages: [{ role: "user", content: prompt }],
  }, { signal });
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
}

// ---- Phase 1: Agent 1 + Agent 2 (stories) -----------------------------------
export async function generateNarrative({ idea, topic, feedback, previousNarrative, signal, onPhase }) {
  // Revisions skip Agent 1 — writer revises the full outline directly.
  if (previousNarrative && feedback) {
    if (onPhase) onPhase("writer");
    return generateNarrativeWriter({
      structure: null,
      idea,
      topic,
      feedback,
      previousNarrative,
      signal,
    });
  }

  if (onPhase) onPhase("architect");
  const structure = await generateStructure({ idea, topic, signal });

  if (onPhase) onPhase("writer");
  return generateNarrativeWriter({ structure, idea, topic, signal });
}

// ---- Phase 2: Agent 3 — JSON generation ---------------------------------------
export async function generateJson({ idea, topic, lessonType, narrative, feedback, previousJson }) {
  const parts = [`Lesson type: ${lessonType}`, `Topic: ${topic}`, `Brief: ${idea}`];
  if (narrative) {
    parts.push(
      "",
      "Approved narrative outline — Agent 3 translates EXACTLY (verbatim card copy, same branches, same endings):",
      narrative,
      "",
      PHASE2_NARRATIVE_FIDELITY,
    );
  }
  if (previousJson && feedback) {
    parts.push(
      "", "Previous JSON draft:", JSON.stringify(previousJson),
      "", `Revise per this feedback (keep the same slug unless told otherwise): ${feedback}`
    );
  }

  const registryCtx = registryContextForGeneration({
    slug: previousJson?.story?.slug,
  });
  if (registryCtx) {
    parts.push("", registryCtx);
  }

  parts.push(
    "",
    phase2JsonSpec(),
    "",
    "Output ONLY the complete lesson JSON. No markdown, no commentary, no code fences.",
  );

  const isRevise = Boolean(previousJson && feedback);
  const text = BACKEND === "api"
    ? await generateJsonApi(parts.join("\n"), lessonType, isRevise)
    : await promptClaude(parts.join("\n"), { lessonType, forJson: !isRevise, forRevise: isRevise });
  return parseJsonLoose(text);
}

async function generateJsonApi(prompt, lessonType, forRevise = false) {
  if (!anthropic) throw new Error("GENERATION_BACKEND=api requires ANTHROPIC_API_KEY");
  const msg = await anthropic.messages.create({
    model: forRevise ? REVISE_MODEL : JSON_MODEL,
    max_tokens: 8000,
    system: systemPromptFor(lessonType),
    messages: [{ role: "user", content: prompt }],
  });
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

// ---- Auto-fix: feed validator errors back to the model -----------------------
export async function fixJson({ json, errors }) {
  const lessonType = json?.story?.lesson_type ?? "story";
  const prompt = [
    "This FRANK lesson JSON failed validation. Fix ONLY the listed problems,",
    "preserving the story content as much as possible. Follow CLAUDE.md.",
    "", "Validation errors:", ...errors.map((e) => `- ${e}`),
    "", "JSON:", JSON.stringify(json),
    "", "Output ONLY the corrected complete JSON. No commentary.",
  ].join("\n");

  const text = BACKEND === "api"
    ? await fixJsonApi(prompt, lessonType)
    : await promptClaude(prompt, { forFix: true, lessonType });
  return parseJsonLoose(text);
}

async function fixJsonApi(prompt, lessonType) {
  if (!anthropic) throw new Error("GENERATION_BACKEND=api requires ANTHROPIC_API_KEY");
  const msg = await anthropic.messages.create({
    model: FIX_MODEL,
    max_tokens: 8000,
    system: systemPromptFor(lessonType),
    messages: [{ role: "user", content: prompt }],
  });
  return parseJsonLoose(msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n"));
}

export function parseJsonLoose(text) {
  const cleaned = text.replace(/```json|```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end === -1) throw new Error("No JSON object found in model output.");
    return JSON.parse(cleaned.slice(start, end + 1));
  }
}
