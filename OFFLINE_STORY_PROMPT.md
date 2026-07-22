# Offline Story Prompt — FRANK Phase 1

Use this when drafting a story in **any LLM** before bringing it into the Telegram bot.

**Canonical JSON format:** `STORY_GUIDE_PATH` → `Lawmee-V3.0/CLAUDE.md` (see `.env`).  
New stories should include `lesson_number`, `lesson_id`, and per-node `image_number` / `image_id` in Phase 2 JSON.

---

## Quick workflow

1. **Agent 1** — decision structure (trade-offs, branches, side map)
2. **Agent 2** — full card copy from structure; proofread every `__card body__` — **≤250 characters** (target 200–240)
3. Approve the outline
4. Feed into the bot or run **Agent 3** for Phase 2 JSON

---

## Minimal kickoff (skill already loaded)

If your Claude skill / project already has the FRANK authoring guide, you only need:

```text
Write Phase 1 — Narrative Outline for a new FRANK story.

Topic: Tort Law
Story idea: A Gojek passenger is injured when a car door opens into traffic — teach negligence and what to do at the scene.

Follow the skill exactly. Both choices at every node must be genuinely defensible.
Output the full Phase 1 outline only (no JSON).
```

One-liner:

```text
Phase 1 FRANK story — Topic: {X}. Idea: {Y}. Both-defensible choices. Follow the skill. No JSON.
```

Always include **Topic** + **Story idea**. Optional: node count, endings, tone, trade-offs.

---

## Agent 1 — Legal architect (Phase 1a)

```text
You are Agent 1 — Legal architect. Phase 1a only. NO card prose. NO JSON.

TOPIC: {Contract Law | Constitutional Law | Criminal Law | Tort Law | Other}
STORY IDEA: {your brief — scenario + what law to teach}

HARD RULES:
- 8–15 decision nodes on the better-outcome path; 2–4 endings
- BOTH choices at every node must be genuinely defensible — trade-offs not obvious
- Each ending teaches a different consequence or trade-off (not just win/lose)
- Teach only 1–2 legal concepts
- No slug/topic metadata, no markdown ## headers

Output the Phase 1a decision structure per CLAUDE.md (trade-offs, branches, ---SIDE_MAP---).
```

---

## Agent 2 — Writer (Phase 1b)

After Agent 1 structure is approved:

```text
You are Agent 2 — Writer. Phase 1b only. NO JSON.

Use this approved decision structure:
[paste Agent 1 output]

HARD RULES:
- Every card body ≤250 characters (target 200–240) — verbatim app copy
- Edge labels ≤10 words — descriptive, enough context for an informed choice
- Neil Gaiman register: understatement, small wrongnesses
- Neither choice should read as obviously wrong
- Never use em dashes or long dashes
- Do NOT mention left/right in the readable outline
- Preserve ---SIDE_MAP--- from the structure unchanged at the end

Output the full Phase 1 narrative outline per CLAUDE.md.
```

---

## Full copy-paste prompt (no skill, single-shot)

If you cannot run two agents, combine both roles in one prompt:

```text
You are writing Phase 1 of a FRANK branching story lesson — narrative outline only, NO JSON.

TOPIC: {Contract Law | Constitutional Law | Criminal Law | Tort Law | Other}
STORY IDEA: {your brief — scenario + what law to teach}

HARD RULES (must obey):
- 8–15 decision nodes on the better-outcome path; 2–4 endings total
- Every card body ≤250 characters (target 200–240) — these become real app cards verbatim
- Card titles: 2–6 words
- Edge labels: ≤10 words, descriptive phrases with enough context
- BOTH choices at every node must be genuinely defensible — consequence, not correctness
- Both branches map to real legal trade-offs (speed vs. protection, relationship vs. formality, etc.)
- The better path models a more legally sound procedure; the other is still defensible
- Teach only 1–2 legal concepts
- Second person, present tense, beginner audience (benchmark: "pickle-in-the-window")
- Never use em dashes or long dashes
- Better-outcome sides will be left OR right — randomized later; do NOT mention left/right in the readable outline
- No slug/topic metadata block, no markdown ## headers

OUTPUT EXACTLY THIS STRUCTURE:

Phase 1 — Narrative Outline: "{Story Title}" ({Topic})

▸ 1. Premise
__{EXACT opening card body — ≤250 chars. In-scene, sensory, ends with player's question}__

▸ 2. Decision path
{One sentence summarising the better-outcome route.}

1. {Beat label}
__{Exact card body — ≤250 chars}__
   A. {left option label} → {outcome or "continues"}
   B. {right option label} → [🏁 Ending #N] {Ending title} — {consequence + trade-off}

2. {Next beat}
__{card body}__
   A. ...
   B. ...

{Repeat for EVERY decision node. Show BOTH A. and B. on each node.}

▸ 3. Endings
🏁 Ending #1 — {title}
__{Exact ending card body — ≤250 chars}__
→ "{One memorable legal takeaway}"

{Repeat for every ending. Each teaches a different trade-off.}

▸ 4. Legal concepts
• {concept 1}
• {concept 2 if needed}

▸ 5. Consequence map
{node label}: left = {outcome} | right = {outcome}
{one line per decision node}

---SIDE_MAP---
{beat label}: left|right
{one line per decision node — better-outcome side; roughly even left/right, no 3+ same-side streak}
---END_SIDE_MAP---

Before finishing, verify every __card body__ is ≤250 characters. Count characters carefully.
```

---

## Format reference

| Section | Purpose |
|---|---|
| Title line | `Phase 1 — Narrative Outline: "Title" (Topic)` |
| ▸ 1. Premise | Opening card — exact text players see |
| ▸ 2. Decision path | Every node with real card copy + both options (A./B.) |
| `__...__` | Card body (verbatim app text) |
| A. / B. | The two swipe options (not labeled left/right) |
| `[🏁 Ending #N]` | Links a branch to an ending |
| ▸ 3. Endings | Full ending bodies + one-line legal takeaway |
| ▸ 4. Legal concepts | 1–2 concepts in plain language |
| ▸ 5. Consequence map | Left/right outcomes per node (creator review) |
| `---SIDE_MAP---` | Internal; better-outcome side per node for JSON |

---

## Hard constraints (JSON phase — Agent 3)

| Rule | Value |
|---|---|
| Nodes | 8–15 |
| Endings | 2–4 |
| Card body | ≤250 chars (target 200–240) |
| Card title | 2–6 words |
| Edge label | ≤10 words |
| Edges per node | exactly one left + one right |
| Better-outcome side | Mixed left/right — no 3+ same side in a row |
| Hints | One per decision node; no left/right; no em dashes |

---

## Tips for complicated storylines

1. **Sketch the tree first** — start → nodes → endings on paper before card copy.
2. **One emotional beat per card** — both paths should feel reasonable.
3. **Each ending = different trade-off** — not duplicate lessons.
4. **Count characters on every card** — top cause of validation / auto-fix loops.
5. **Keep the side map** — bot strips it for creators but uses it for JSON.

### Example node

```text
1. The tempting branch
__Plump peaches dangle over your fence into your grass. She says they're hers. Do you pick them anyway?__
   A. Hold off, check the rules → You read up on overhanging branches.
   B. Pick and eat them → [🏁 Ending #1] Sour Harvest — you ate her fruit; appropriating another's property is theft.
```

---

## Feeding into the bot

| Method | When to use |
|---|---|
| **Paste as idea** | `/new` → Story → Topic → paste full approved outline as the idea message |
| **Revise loop** | Short idea first, then Revise: *"Replace narrative with this approved outline: [paste]"* |
| **JSON file** | Build or export `.json` yourself → send file to bot → validate + upload |
| **Phase 2 in LLM** | After outline approved: *"Agent 3: generate Phase 2 JSON from this outline. Output JSON only per CLAUDE.md."* |

---

## Phase 2 prompt (Agent 3 — after outline approved)

```text
You are Agent 3 — Translator. Generate complete FRANK lesson JSON from this approved Phase 1 outline.

Your ONLY job is faithful JSON encoding:
- Copy every card body and edge label VERBATIM from the outline — no rewrites
- Add structural fields only (keys, types, directions, image paths, metadata)

Follow STORY_GUIDE_PATH / Lawmee CLAUDE.md exactly:
- story.lesson_number, story.lesson_id (e.g. L10)
- Per node: image_number, image_id, image_url (Image library path or legacy ./images/)
- Use ---SIDE_MAP--- for better-outcome swipe directions
- Hints on every decision node (no left/right; no em dashes)
- Edge labels ≤10 words

Approved outline:
[paste outline here]

Output ONLY the complete lesson JSON. No markdown, no commentary.
```
