// validate.mjs — FRANK story/quiz JSON validator (Lawmee V3 format)
import { lookupBySlug, loadStoryRegistry, reservedSlugs, lessonIdFromNumber } from "./story-registry.mjs";

export const MAX_BODY = 250;
export const TARGET_BODY_MIN = 200;
export const TARGET_BODY_MAX = 240;
export const MAX_EDGE_LABEL_WORDS = 10;

const LESSON_ID_RE = /^L\d{2}$/;
const IMAGE_ID_RE = /^L\d{2}-I\d{2}$/;
const IMAGE_URL_FILENAME_RE = /Lesson#(\d{2})_Image(\d{2})\.png$/;

const LONG_DASH_RE = /[\u2013\u2014\u2212]|(?:^|\s)--(?:\s|$)/;
const SWIPE_SIDE_RE = /\b(?:swipe\s+)?(?:to\s+the\s+)?(?:left|right)\b/i;

const SIDE_MAP_BLOCK =
  /---(?:SIDE_MAP|ANSWER_KEY|CONSEQUENCE_MAP)---([\s\S]*?)---END_(?:SIDE_MAP|ANSWER_KEY|CONSEQUENCE_MAP)---/;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function wordCount(s) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function hasLongDash(text) {
  return typeof text === "string" && LONG_DASH_RE.test(text);
}

function mentionsSwipeSide(text) {
  return typeof text === "string" && SWIPE_SIDE_RE.test(text);
}

function usesImageLibrary(url) {
  return typeof url === "string" && url.includes("Image library");
}

function usesNewImageFormat(story, nodes) {
  if (story?.lesson_number != null || story?.lesson_id) return true;
  return (nodes ?? []).some((n) => usesImageLibrary(n.image_url) || usesImageLibrary(n.image_url_back));
}

function parseImageUrlNumbers(url) {
  if (typeof url !== "string") return null;
  const m = url.match(IMAGE_URL_FILENAME_RE);
  if (!m) return null;
  return { lesson: Number(m[1]), image: Number(m[2]) };
}

function collectImageNumbers(nodes) {
  const nums = [];
  for (const n of nodes) {
    if (n.image_number != null) nums.push({ node: n.key, n: n.image_number, side: "front" });
    if (n.image_number_back != null) nums.push({ node: n.key, n: n.image_number_back, side: "back" });
  }
  return nums;
}

/** Parse better-outcome side per decision beat from Phase 1 narrative (SIDE_MAP or legacy ANSWER_KEY). */
export function parseSideMap(narrative) {
  if (!narrative || typeof narrative !== "string") return [];
  const block = narrative.match(SIDE_MAP_BLOCK);
  if (!block) return [];

  const sides = [];
  for (const line of block[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const m = trimmed.match(/^(.+?):\s*(left|right)\s*$/i);
    if (m) sides.push({ label: m[1].trim(), side: m[2].toLowerCase() });
  }
  return sides;
}

function validateBetterOutcomeStreak(sides) {
  const issues = [];
  if (sides.length < 3) return issues;

  let streak = 1;
  for (let i = 1; i < sides.length; i++) {
    if (sides[i].side === sides[i - 1].side) {
      streak++;
      if (streak >= 3) {
        issues.push(
          `Better-outcome side streak: "${sides[i - 2].label}", "${sides[i - 1].label}", "${sides[i].label}" are all "${sides[i].side}" (max 2 in a row).`,
        );
        break;
      }
    } else {
      streak = 1;
    }
  }

  const leftCount = sides.filter((s) => s.side === "left").length;
  const rightCount = sides.length - leftCount;
  const imbalance = Math.abs(leftCount - rightCount);
  if (sides.length >= 4 && imbalance > Math.ceil(sides.length / 2)) {
    issues.push(
      `Better-outcome sides skewed (${leftCount} left, ${rightCount} right across ${sides.length} nodes). Aim for rough balance.`,
    );
  }

  return issues;
}

export function validateLesson(data, { narrative } = {}) {
  const errors = [];
  const warnings = [];

  if (!data || typeof data !== "object") {
    return { ok: false, errors: ["Root is not a JSON object."], warnings };
  }

  const story = data.story;
  const nodes = data.nodes;
  const edges = data.edges;
  const hints = data.hints ?? [];

  // ---- metadata ----
  if (!story || typeof story !== "object") {
    errors.push("Missing `story` metadata object.");
  } else {
    if (!story.slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(story.slug)) {
      errors.push(`Invalid slug: "${story.slug}" (lowercase + hyphens only).`);
    }
    if (!story.title) errors.push("Missing story.title.");
    if (story.status !== "published" && story.status !== "draft") {
      errors.push(`story.status must be "published" or "draft" (got "${story.status}").`);
    }
    if (story.lesson_type !== "story" && story.lesson_type !== "quiz") {
      errors.push(`story.lesson_type must be "story" or "quiz" (got "${story.lesson_type}").`);
    }
    if (!story.topic) warnings.push("No topic set - lesson won't appear in topic filter without a SQL UPDATE.");
    if (story.lesson_number == null) {
      warnings.push("No story.lesson_number — assign in JSON or story-registry.json.");
    } else if (typeof story.lesson_number !== "number" || story.lesson_number < 1) {
      errors.push(`story.lesson_number must be a positive integer (got ${story.lesson_number}).`);
    }
    if (!story.lesson_id) {
      warnings.push("No story.lesson_id — use L01, L02, … (zero-padded).");
    } else if (!LESSON_ID_RE.test(story.lesson_id)) {
      warnings.push(`story.lesson_id "${story.lesson_id}" should match L{NN} (e.g. L01, L09).`);
    } else if (story.lesson_number != null) {
      const expected = lessonIdFromNumber(story.lesson_number);
      if (story.lesson_id !== expected) {
        warnings.push(`story.lesson_id "${story.lesson_id}" does not match lesson_number ${story.lesson_number} (expected ${expected}).`);
      }
    }
    const regRow = story.slug ? lookupBySlug(story.slug) : null;
    if (regRow) {
      if (story.lesson_number != null && story.lesson_number !== regRow.lesson_number) {
        warnings.push(
          `slug "${story.slug}" is lesson_number ${regRow.lesson_number} in registry but JSON has ${story.lesson_number}.`,
        );
      }
      if (story.lesson_id && story.lesson_id !== regRow.lesson_id) {
        warnings.push(
          `slug "${story.slug}" is ${regRow.lesson_id} in registry but JSON has ${story.lesson_id}.`,
        );
      }
      if (!story.lesson_number) {
        warnings.push(`Use registry IDs for "${story.slug}": lesson_number ${regRow.lesson_number}, lesson_id ${regRow.lesson_id}.`);
      }
    } else if (story.slug && loadStoryRegistry().path) {
      const taken = reservedSlugs();
      if (taken.includes(story.slug)) {
        warnings.push(`Slug "${story.slug}" appears reserved — verify story-registry.json.`);
      }
    }

    if (story.lesson_number != null) {
      if (story.cover_image_number == null) {
        warnings.push(
          "Missing story.cover_image_number — use 0 for cover (L{NN}-I00); card images start at 1.",
        );
      } else if (story.cover_image_number !== 0) {
        errors.push(
          `story.cover_image_number must be 0 for cover (got ${story.cover_image_number}). Card images use 1, 2, 3… on nodes.`,
        );
      }
      if (story.cover_image_id && story.lesson_id) {
        const expectedCover = `${story.lesson_id}-I00`;
        if (story.cover_image_id !== expectedCover) {
          warnings.push(
            `story.cover_image_id "${story.cover_image_id}" expected "${expectedCover}" for cover.`,
          );
        }
      }
    }
  }

  if (!Array.isArray(nodes) || nodes.length === 0) {
    errors.push("`nodes` must be a non-empty array.");
    return { ok: false, errors, warnings };
  }
  if (!Array.isArray(edges)) {
    errors.push("`edges` must be an array.");
    return { ok: false, errors, warnings };
  }

  const isQuiz = story?.lesson_type === "quiz";
  const newImageFormat = usesNewImageFormat(story, nodes);
  const keys = new Set();

  // ---- nodes ----
  for (const n of nodes) {
    const id = n.key ?? "(missing key)";
    if (!n.key) errors.push("A node is missing `key`.");
    else if (keys.has(n.key)) errors.push(`Duplicate node key: "${n.key}".`);
    else keys.add(n.key);

    if (!n.title) errors.push(`Node "${id}": missing title.`);
    else {
      const wc = n.title.trim().split(/\s+/).length;
      if (wc < 2 || wc > 6) warnings.push(`Node "${id}": title has ${wc} words (recommended 2-6).`);
    }

    if (!n.body) errors.push(`Node "${id}": missing body.`);
    else {
      if (n.body.length > MAX_BODY) {
        errors.push(`Node "${id}": body is ${n.body.length} chars (max ${MAX_BODY}).`);
      } else if (n.body.length > TARGET_BODY_MAX) {
        warnings.push(`Node "${id}": body is ${n.body.length} chars (target ${TARGET_BODY_MIN}–${TARGET_BODY_MAX}).`);
      } else if (n.body.length < TARGET_BODY_MIN && !isQuiz) {
        warnings.push(`Node "${id}": body is ${n.body.length} chars (target ${TARGET_BODY_MIN}–${TARGET_BODY_MAX}).`);
      }
      if (hasLongDash(n.body)) {
        errors.push(`Node "${id}": body contains em dash or long dash (use commas or periods instead).`);
      }
    }

    if (!n.image_url) errors.push(`Node "${id}": missing image_url.`);

    if (newImageFormat) {
      if (n.image_number == null) {
        warnings.push(`Node "${id}": missing image_number.`);
      } else if (typeof n.image_number !== "number" || n.image_number < 1) {
        errors.push(
          `Node "${id}": image_number must be ≥ 1 (0 / I00 is reserved for story cover).`,
        );
      }
      if (!n.image_id) {
        warnings.push(`Node "${id}": missing image_id.`);
      }
    } else if (usesImageLibrary(n.image_url)) {
      if (n.image_number == null) warnings.push(`Node "${id}": Image library path but missing image_number.`);
      if (!n.image_id) warnings.push(`Node "${id}": Image library path but missing image_id.`);
    }

    if (n.image_id && !IMAGE_ID_RE.test(n.image_id)) {
      warnings.push(`Node "${id}": image_id "${n.image_id}" should match L01-I01 format.`);
    } else if (newImageFormat && n.image_id && story?.lesson_id && n.image_number != null) {
      const expected = `${story.lesson_id}-I${pad2(n.image_number)}`;
      if (n.image_id !== expected) {
        warnings.push(`Node "${id}": image_id "${n.image_id}" expected "${expected}".`);
      }
    }

    if (n.image_id_back && !IMAGE_ID_RE.test(n.image_id_back)) {
      warnings.push(`Node "${id}": image_id_back "${n.image_id_back}" should match L01-I01 format.`);
    }

    if (n.image_url && (newImageFormat || usesImageLibrary(n.image_url))) {
      const parsed = parseImageUrlNumbers(n.image_url);
      if (!parsed) {
        warnings.push(`Node "${id}": image_url should end with Lesson#{NN}_Image{II}.png (e.g. Lesson#10_Image01.png).`);
      } else {
        if (story?.lesson_number != null && parsed.lesson !== story.lesson_number) {
          warnings.push(`Node "${id}": image_url lesson #${parsed.lesson} does not match story.lesson_number ${story.lesson_number}.`);
        }
        if (n.image_number != null && parsed.image !== n.image_number) {
          warnings.push(`Node "${id}": image_url Image${pad2(parsed.image)} does not match image_number ${n.image_number}.`);
        }
      }
    }

    if (n.image_url_back && usesImageLibrary(n.image_url_back)) {
      const parsed = parseImageUrlNumbers(n.image_url_back);
      if (!parsed) {
        warnings.push(`Node "${id}": image_url_back should end with Lesson#{NN}_Image{II}.png.`);
      }
    }

    if (n.image_url_back) {
      if (n.image_number_back == null) warnings.push(`Node "${id}": flip card missing image_number_back.`);
      if (!n.image_id_back) warnings.push(`Node "${id}": flip card missing image_id_back.`);
    }

    if (isQuiz) {
      if (n.type !== "question") errors.push(`Node "${id}": quiz nodes must be type "question".`);
      if (n.correct_answer !== "left" && n.correct_answer !== "right") {
        errors.push(`Node "${id}": correct_answer must be "left" or "right".`);
      }
      if (!n.left_label) errors.push(`Node "${id}": missing left_label.`);
      if (!n.right_label) errors.push(`Node "${id}": missing right_label.`);
    } else {
      if (!["start", "normal", "ending"].includes(n.type)) {
        errors.push(`Node "${id}": invalid type "${n.type}".`);
      }
    }
  }

  if (newImageFormat && nodes.length > 0) {
    const entries = collectImageNumbers(nodes);
    if (entries.length > 0) {
      const sorted = [...entries].sort((a, b) => a.n - b.n);
      const expected = sorted.map((_, i) => i + 1);
      const actual = sorted.map((e) => e.n);
      const sequential = actual.every((n, i) => n === expected[i]);
      if (!sequential) {
        const detail = entries.map((e) => `${e.node}(${e.side})=${e.n}`).join(", ");
        warnings.push(`image_number values should be sequential 1…N on nodes (0 is cover only; found: ${detail}).`);
      }
      const dupes = actual.filter((n, i) => actual.indexOf(n) !== i);
      if (dupes.length) {
        warnings.push(`Duplicate image_number value(s): ${[...new Set(dupes)].join(", ")}.`);
      }
    }
  }

  // ---- start node ----
  const startNodes = nodes.filter((n) => n.is_start === true);
  if (startNodes.length !== 1) {
    errors.push(`Exactly one node must have is_start: true (found ${startNodes.length}).`);
  } else if (!isQuiz && startNodes[0].type !== "start") {
    errors.push(`Start node "${startNodes[0].key}" must have type "start".`);
  }

  // ---- edges ----
  const outgoing = new Map();
  for (const e of edges) {
    if (!keys.has(e.from)) errors.push(`Edge from "${e.from}": no such node.`);
    if (!keys.has(e.to)) errors.push(`Edge to "${e.to}": no such node.`);

    if (isQuiz) {
      if (e.direction !== "both") errors.push(`Quiz edge ${e.from} -> ${e.to}: direction must be "both".`);
    } else {
      if (e.direction !== "left" && e.direction !== "right") {
        errors.push(`Story edge ${e.from} -> ${e.to}: direction must be "left" or "right" (got "${e.direction}").`);
      }
      if (!e.label) {
        warnings.push(`Edge ${e.from} -> ${e.to}: missing label (swipe button text).`);
      } else {
        const wc = wordCount(e.label);
        if (wc > MAX_EDGE_LABEL_WORDS) {
          errors.push(`Edge ${e.from} -> ${e.to}: label has ${wc} words (max ${MAX_EDGE_LABEL_WORDS}).`);
        }
        if (hasLongDash(e.label)) {
          errors.push(`Edge ${e.from} -> ${e.to}: label contains em dash or long dash.`);
        }
      }
    }

    const o = outgoing.get(e.from) ?? {};
    o[e.direction] = (o[e.direction] ?? 0) + 1;
    outgoing.set(e.from, o);
  }

  if (!isQuiz) {
    for (const n of nodes) {
      const o = outgoing.get(n.key) ?? {};
      if (n.type === "ending" && Object.keys(o).length > 0) {
        errors.push(`Ending node "${n.key}" has outgoing edges.`);
      }
      if ((o.left ?? 0) > 1) errors.push(`Node "${n.key}": more than one LEFT edge.`);
      if ((o.right ?? 0) > 1) errors.push(`Node "${n.key}": more than one RIGHT edge.`);
      if (n.type !== "ending") {
        if (!o.left) errors.push(`Node "${n.key}": missing LEFT edge (every decision node needs both sides).`);
        if (!o.right) errors.push(`Node "${n.key}": missing RIGHT edge (every decision node needs both sides).`);
      }
    }
    const endings = nodes.filter((n) => n.type === "ending").length;
    if (endings === 0) errors.push("Story has no ending nodes.");
    else if (endings < 2 || endings > 4) warnings.push(`Story has ${endings} endings (recommended 2-4).`);

    // reachability from start
    if (startNodes.length === 1) {
      const adj = new Map();
      for (const e of edges) {
        if (!adj.has(e.from)) adj.set(e.from, []);
        adj.get(e.from).push(e.to);
      }
      const seen = new Set([startNodes[0].key]);
      const stack = [startNodes[0].key];
      while (stack.length) {
        for (const next of adj.get(stack.pop()) ?? []) {
          if (!seen.has(next)) { seen.add(next); stack.push(next); }
        }
      }
      for (const k of keys) {
        if (!seen.has(k)) warnings.push(`Node "${k}" is unreachable from the start node.`);
      }
    }

    // ---- hints (stories) ----
    const decisionNodes = nodes.filter((n) => n.type === "start" || n.type === "normal");
    const hintByNode = new Map();
    for (const h of hints) {
      if (!keys.has(h.node)) {
        warnings.push(`Hint references unknown node "${h.node}".`);
        continue;
      }
      if (hintByNode.has(h.node)) {
        errors.push(`Node "${h.node}": multiple hints (exactly one per decision node).`);
      } else {
        hintByNode.set(h.node, h);
      }
      if (!h.text) {
        errors.push(`Hint for node "${h.node}": missing text.`);
      } else {
        if (mentionsSwipeSide(h.text)) {
          errors.push(`Hint for node "${h.node}": must not mention left/right or swiping a side.`);
        }
        if (hasLongDash(h.text)) {
          errors.push(`Hint for node "${h.node}": contains em dash or long dash.`);
        }
      }
    }
    for (const n of decisionNodes) {
      if (!hintByNode.has(n.key)) {
        errors.push(`Node "${n.key}": missing hint (one required per decision node).`);
      }
    }
    for (const h of hints) {
      const node = nodes.find((n) => n.key === h.node);
      if (node?.type === "ending") {
        errors.push(`Ending node "${h.node}": must not have a hint.`);
      }
    }

    // ---- better-outcome side distribution (from Phase 1 narrative) ----
    const sideMap = parseSideMap(narrative);
    if (sideMap.length === 0 && narrative) {
      warnings.push("No ---SIDE_MAP--- block in narrative — cannot verify better-outcome side distribution.");
    } else if (sideMap.length > 0) {
      for (const issue of validateBetterOutcomeStreak(sideMap)) {
        warnings.push(issue);
      }
    }
  } else {
    const froms = edges.map((e) => e.from);
    if (new Set(froms).size !== froms.length) {
      errors.push("Quiz edges must form a single chain (a question has multiple outgoing edges).");
    }
    if (edges.length !== nodes.length - 1) {
      warnings.push(`Quiz has ${nodes.length} questions but ${edges.length} edges (expected ${nodes.length - 1}).`);
    }
  }

  // ---- hints (quizzes — optional, no strict count) ----
  if (isQuiz) {
    for (const h of hints) {
      if (!keys.has(h.node)) warnings.push(`Hint references unknown node "${h.node}".`);
      if (h.text && hasLongDash(h.text)) {
        errors.push(`Hint for node "${h.node}": contains em dash or long dash.`);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function lessonSummary(data) {
  const s = data.story ?? {};
  const nodes = data.nodes ?? [];
  const endings = nodes.filter((n) => n.type === "ending").length;
  const lessonLabel = s.lesson_id
    ?? (s.lesson_number != null ? lessonIdFromNumber(s.lesson_number) : null);
  const titleLine = lessonLabel
    ? `${lessonLabel} — ${s.title ?? "(untitled)"}`
    : (s.title ?? "(untitled)");
  const lines = [
    titleLine,
    `slug: ${s.slug}  |  type: ${s.lesson_type}  |  topic: ${s.topic ?? "-"}`,
    ...(s.lesson_number != null ? [`lesson_number: ${s.lesson_number}`] : []),
    `${nodes.length} nodes, ${(data.edges ?? []).length} edges` +
      (s.lesson_type === "story" ? `, ${endings} endings` : ""),
    "",
    ...nodes.slice(0, 25).map((n) => {
      const img = n.image_number != null ? ` [img ${n.image_number}]` : "";
      return `- ${n.key} (${n.type}): ${n.title}${img}`;
    }),
  ];
  if (nodes.length > 25) lines.push(`...and ${nodes.length - 25} more`);
  return lines.join("\n");
}
