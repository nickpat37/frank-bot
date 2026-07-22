# CLAUDE.md — FRANK Story Authoring Guide (local fallback)

> **Canonical guide:** set `STORY_GUIDE_PATH` in `.env` to the Lawmee V3 guide
> (`Lawmee-V3.0/CLAUDE.md`) for the latest JSON format (`lesson_number`, `image_id`, Image library paths).

The bot loads the guide from `STORY_GUIDE_PATH` (see `guidelines.mjs`). This file is kept for offline / narrative-only reference when the external path is unavailable. **Where this file conflicts with the canonical guide, the canonical guide wins.**

---

## 1. Workflow — three agents, two phases

**Phase 1 — Narrative (Agent 1 + Agent 2):**
- **Agent 1 — Legal architect.** A legal expert in disputes and civil litigation.
  Designs decisions where the legal, logical, moral, and emotional differences
  between the two options are NOT obvious. Both must be genuinely defensible;
  one simply leads to a better outcome.
- **Agent 2 — Writer.** A screenwriter with 10 years of TV experience. Writes
  all narration and edge labels (reference: Neil Gaiman register: understatement,
  small wrongnesses, the setting as quiet witness). Use the strongest available
  creative model (Opus or Fable).
- Present the outline (premise, cards, decision rationale, endings, consequence
  map) and wait for explicit approval before any JSON.

**Phase 2 — JSON translation (Agent 3):**
- **Agent 3 — Translator.** Use a lower-tier model (Haiku or Sonnet). Its ONLY
  job is converting the approved script to valid JSON:
  - Use the EXACT approved narration for every `body`. No rewrites or adjustments.
  - Use the EXACT approved option text for every edge `label`. No changes.
  - Add only structural fields (keys, types, directions, image paths, metadata).
  - Run validation, then ASK PERMISSION before uploading to Supabase.
    Never upsert without explicit approval.

Never skip Phase 1 for a new story. Quizzes and refinements of an already-approved
story may go straight to Phase 2.

---

## 2. Story metadata

Every file starts with a `story` block:

```json
{
  "story": {
    "slug": "lowercase-with-hyphens",
    "title": "Display Title",
    "description": "One sentence: what the player does + what the law teaches.",
    "status": "published",
    "lesson_type": "story",
    "topic": "Contract Law",
    "lesson_number": 10,
    "lesson_id": "L10",
    "cover_image_number": 0,
    "cover_image_id": "L10-I00",
    "cover_image_url": "../Image library/Lesson#10_{slug}/Lesson#10_Image00.png"
  }
}
```

- `topic` must be one of: `Contract Law`, `Constitutional Law`, `Criminal Law`,
  `Tort Law`, `Other` — or an approved custom category (e.g. `Heart & Clause`).
  New categories need a SQL seed snippet; flag this to the user.
- `lesson_number` / `lesson_id` — assign from `story-import/story-registry.json`.
  `lesson_id` = `L{NN}` (zero-padded, e.g. `L01`, `L10`).
- Cover: `cover_image_number` is always **0**; card images on nodes start at **1**.
- Never reuse an existing slug (`broken-contract`, `demo`, `my-quiz`,
  `pickle-in-the-window`, etc.).

---

## 3. Structure rules (hard constraints)

| Rule | Value |
|------|-------|
| Node count | 8–15 |
| Endings | 2–4 recommended (5 acceptable if every decision node needs two live choices) |
| Start node | exactly one, `type: "start"` + `is_start: true` |
| Body text | **max 250 characters** (target 200–240); count every character |
| Title | **2–6 words** |
| Edge direction | only `"left"` or `"right"` — never `"both"` in stories |
| Edges per decision node | exactly one left AND one right (no dead swipes) |
| Ending nodes | zero outgoing edges |
| Edge labels | Descriptive phrases, **max 10 words** — enough context for an informed choice |
| Image paths | `../Image library/Lesson#{NN}_{slug}/Lesson#{NN}_Image{II}.png` |
| Per-node image fields | `image_number` (1, 2, 3…), `image_id` (`L{NN}-I{II}`), `image_url` |

**No dangling choices.** If a node only has one meaningful continuation, either
merge it into the previous card or invent a second branch (usually a new ending
that punishes impatience or shortcuts). A swipe that does nothing is a bug.

Node image example:

```json
{
  "key": "intro",
  "type": "start",
  "title": "Scene Title",
  "body": "Opening narration — ≤250 characters (target 200–240).",
  "image_number": 1,
  "image_id": "L10-I01",
  "image_url": "../Image library/Lesson#10_my-story/Lesson#10_Image01.png",
  "is_start": true
}
```

Legacy fallback (still valid if not using Image library): `"./images/{node_key}.png"`

---

## 4. Decision sides — always vary

**Do NOT put the better-outcome choice on the same side every time.** Players
pattern-swipe without reading when one side is always "safer."

- Vary which side leads to which consequence, node by node.
- Aim for a roughly even left/right distribution across the story.
- Never let the same side carry the better outcome more than twice in a row.
- Deliver a consequence-map table alongside the JSON (node → left outcome / right outcome)
  so the creator can verify the distribution at a glance.

Example distribution (from `pickle-in-the-window`):
`right → left → right → left`

**Neither choice needs to be wrong.** Both choices should be genuinely defensible.
The side variation prevents pattern-swiping — it does not mark one side as correct.

---

## 5. Storytelling style

Every card must earn its swipe. The benchmark is `pickle-in-the-window`.

**Opening card (start node):**
- Open in-scene with one sensory detail ("Rain streaks the glass"), not a summary.
- Plant the stakes AND a seed of doubt that pays off later
  ("a torn ear, just like Pickle… Is it him?").
- End on the question the player must answer.

**Decision cards (normal nodes):**
- One emotional beat per card: relief, doubt, urgency, temptation.
- Both choices should feel genuinely reasonable. Give the player enough context
  to understand the real trade-off, not an obvious prompt to pick the safer option.
- **The legal, logical, moral, and emotional differences between the two options
  must not be obvious.** Both should read as potentially correct; only their
  downstream consequences separate them. If a player can spot the better option
  without thinking, the node has failed.
- The distinction between choices is consequence, not correctness: speed vs. protection,
  relationship vs. formality, action vs. process.
- End every decision card on a clear tension or direct question.

**Ending cards:**
- Endings ARE the lesson. Each ending states **what happened** + **the legal
  principle in one memorable line**:
  - "Speed without structure leaves you exposed."
  - "Evidence turns intention into obligation."
  - "A lawyer's draft costs more upfront. It protects everything downstream."
- Each ending must illustrate a *different* consequence or trade-off — not just
  failure vs. success, but different risk profiles, costs, or legal protections.
- Emotional payoff first, principle second.

**Voice:**
- Second person, present tense ("You spot…", "You can't wait.").
- Short sentences. Concrete nouns. No legal jargon unless the card explains it.
- **Never use em dashes or long dashes in narration, labels, or hints.** Use
  commas, periods, or sentence breaks instead.
- Beginner audience: students, interns, curious adults. Engaging, never academic.
- The player is often (not always) a law intern or an ordinary person in a
  legal jam; emotional, relatable scenarios scale learning
  (pets, relationships, small businesses, travel).

---

## 6. Hints

- One hint per **decision node** (start + normal). Endings get no hints.
- Hints nudge the reasoning without spoiling the side:
  - Good: "Many grey tabbies look alike. Proof beats a hunch."
  - Bad: "Swipe left to scan the chip."
- Never reference left/right in a hint (sides are randomized).

---

## 7. Legal pedagogy

- Teach **1–2 legal concepts per story**, no more.
- Both branches should map to real, distinguishable legal consequences — not
  necessarily failure modes, but different trade-offs: speed vs. legal protection,
  relationship preservation vs. formal enforceability, cost vs. thoroughness.
- The "better" path models a more legally sound procedure; the other path should
  still be defensible — just with a different risk profile or outcome.
- Endings must be legally accurate; if a point is jurisdiction-dependent, keep
  the principle general rather than citing specific statutes.

---

## 8. Validation (run before delivering)

Run validation on the generated JSON. It must verify:

- [ ] Valid JSON, no trailing commas
- [ ] Exactly one `is_start: true` node with `type: "start"`
- [ ] Every body ≤ 250 chars (target 200–240); every title 2–6 words
- [ ] All `edge.from`/`edge.to` reference existing keys
- [ ] Directions only `left`/`right`; no node has two edges on the same side
- [ ] Every non-ending node has BOTH a left and a right edge
- [ ] Ending nodes have no outgoing edges
- [ ] Edge labels ≤ 10 words
- [ ] Better-outcome sides are varied (no 3+ streak on same side)
- [ ] One hint per decision node; hints don't mention sides
- [ ] No em dashes or long dashes in any `body`, `label`, or hint text
- [ ] `body` and `label` text matches the approved narrative EXACTLY (Agent 3 translates, never rewrites)

Report the validation result and the consequence-map table in chat.

---

## 9. Delivery & follow-ups

1. Save the file to `/mnt/user-data/outputs/{slug}.json` and present it.
2. Summarize in chat: what the story teaches, the branch map, the consequence map,
   and anything that deviates from a guideline with the reason.
3. **Ask permission before any Supabase upload.** Never upsert without explicit approval.
4. After upload approval, remind the user of remaining steps:
   - Assign `lesson_number` in `story-import/story-registry.json`
   - Drop images into `story-import/Image library/Lesson#{NN}_{slug}/`
   - `cd story-import && node import-story.mjs seed/{slug}.json --bucket story-assets --public`
   - SQL `UPDATE stories SET topic = '...'` if the topic column needs setting
5. Offer image prompt generation for the nodes as a natural follow-up.

---

## 10. Quick reference — gold-standard ending lines

Endings should capture the specific legal trade-off of that path — not just "you won" or "you lost," but *why* one approach produced a better outcome.

| Consequence / trade-off | Line |
|---|---|
| Taking property back by force | "Self-help is no defence." |
| Acting without verification | "A hunch isn't proof." |
| Not reporting a crime | "Silence has a cost." |
| Rushing lawful process | "Patience pays." |
| Lawful recovery succeeds | "Proof and patience win the day." |
| Speed over documentation | "Speed without structure leaves you exposed." |
| Evidence + written agreement | "Evidence turns intention into obligation." |
| Lawyer-mediated settlement | "A lawyer's draft costs more upfront. It protects everything downstream." |
