# FRANK Story Bot

A Telegram bot that turns a story idea into a validated FRANK lesson JSON and uploads it
straight into the Supabase `stories` table — replacing the manual
"chat → copy JSON → validate → import-story.mjs" loop.

## How it works

```
/new
 ├─ pick Story or Quiz
 ├─ pick topic (Contract Law, Tort Law, ...)
 ├─ describe the idea in one message
 │
 ├─ STORY: Agent 1 (legal architect) → Agent 2 (writer) → narrative outline
 │    └─ you Approve / Revise it (matches your usual two-phase workflow)
 │
 ├─ Agent 3 (translator) generates the full lesson JSON
 ├─ built-in validator checks all FRANK V3 rules:
 │    body <= 250 chars (target 200-240), edge labels <= 10 words,
 │    title 2-6 words, one start node, left/right edges only,
 │    endings have no outgoing edges, hints per decision node,
 │    no em dashes, better-outcome side distribution,
 │    no broken key references, reachability, quiz chain integrity
 ├─ if validation fails, errors are fed back to Claude automatically (max 2 fix attempts)
 │
 ├─ you get: summary + validation report + the .json file itself
 └─ buttons: Upload to Supabase / Revise / Regenerate / Cancel
```

Upload is an **upsert by slug** via Lawmee's `import-story.mjs` — same behavior as
running the importer manually (re-uploading a slug updates the existing row). Images in
`story-import/Image library/` are uploaded to Supabase Storage with numbered paths.
The bot warns you if the slug already exists.

You can also **send any .json file** to the bot — it validates it and offers to upload.

## Model split (Claude Code for everything)

| Phase | Agent | Engine | Config |
|---|---|---|---|
| Phase 1a — decision structure | Agent 1 (Legal architect) | **Claude Code** (Opus / Fable) | `GENERATION_MODEL` |
| Phase 1b — narrative outline | Agent 2 (Writer) | **Claude Code** (Opus / Fable) | `GENERATION_MODEL` |
| Phase 2 — JSON translation | Agent 3 (Translator) | **Claude Code** (Sonnet / Haiku) | `GENERATION_JSON_MODEL` |
| Validation auto-fix | — | **Claude Code** (Sonnet) | `GENERATION_FIX_MODEL` |
| Supabase upload | — | **Claude Code** + `uploader` sub-agent | `UPLOAD_*`, `LAWMEE_STORY_IMPORT_DIR` |

Both story generation and upload spawn `claude -p` — no direct Anthropic API calls unless you set `GENERATION_BACKEND=api`.

```env
# Story generation (Claude Code)
GENERATION_BACKEND=claude-code
GENERATION_MODEL=opus
GENERATION_FIX_MODEL=sonnet
GENERATION_GATEWAY_URL=http://127.0.0.1:8082   # free CC gateway, or leave empty for subscription

# Upload (Claude Code + Ollama sub-agent)
UPLOAD_BACKEND=claude-code
UPLOAD_USE_OLLAMA=1
UPLOAD_SUBAGENT_MODEL=gemma4:latest
```

Set `GENERATION_BACKEND=api` + `ANTHROPIC_API_KEY` to use the direct API instead.
Set `UPLOAD_BACKEND=direct` to skip agents and upload inline always.

**Auto upload order** (when `UPLOAD_BACKEND=auto`):
1. Ollama via Claude Code (20s timeout) — skipped if Ollama is down
2. Free CC gateway (20s timeout) — skipped if gateway is down
3. **Direct Lawmee import** (fallback, ~2–120s) — runs `import-story.mjs` with images

**Prerequisites:**
- `claude` CLI installed (`claude --version`)
- Claude subscription, free CC gateway, or Ollama for generation
- Ollama running for upload sub-agent if `UPLOAD_USE_OLLAMA=1`

## Setup

```bash
cd frank-bot
npm install
cp .env.example .env
# fill in the four values (see below)
npm start
```

### .env values

| Variable | Where to get it |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Message @BotFather on Telegram → /newbot |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `SUPABASE_URL` | Same as `story-import/.env` (project root URL, no `/rest/v1/`) |
| `SUPABASE_SERVICE_ROLE` | Same as `story-import/.env` (service_role key, NOT anon) |
| `ALLOWED_USER_IDS` | **Set this!** Your Telegram user ID from @userinfobot |
| `GENERATION_MODEL` | Narrative outline (`claude-opus-4-8`) |
| `GENERATION_JSON_MODEL` | Initial JSON from approved narrative (`sonnet`) |
| `GENERATION_REVISE_MODEL` | Narrative/JSON revisions (`sonnet`) |
| `GENERATION_FIX_MODEL` | Validation auto-fix passes (`sonnet`) |
| `STORY_GUIDE_PATH` | Path to `Lawmee-V3.0/CLAUDE.md` (lesson JSON format) |
| `STORY_REGISTRY_PATH` | Path to `story-import/story-registry.json` (lesson_number IDs) |
| `LAWMEE_STORY_IMPORT_DIR` | Path to `Lawmee-V3.0/story-import` (runs `import-story.mjs` on upload) |

### Security note (important)

This bot holds your **service_role key**, which bypasses row-level security.
Always set `ALLOWED_USER_IDS` so only you can talk to it. If you ever share the
bot's username publicly without that lock, anyone could write to your database.

## What it does NOT do (yet)

- **Registry updates** — after publishing a new lesson, add the slug to `story-import/story-registry.json` in Lawmee V3.
- **New topic categories** still need a one-time SQL seed in Supabase before they appear in the topic filter.

### Upload prerequisites

1. `LAWMEE_STORY_IMPORT_DIR` points at Lawmee `story-import/` (see `.env.example`).
2. `story-import/.env` has `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE` (project root URL, no `/rest/v1/`).
3. Run `add-lesson-numbers.sql` once if `lesson_number` / `lesson_id` columns are missing.
4. Place PNGs under `story-import/Image library/Lesson#NN_{slug}/` before upload (or cards show placeholders).

## Running it long-term

**Cloud (recommended — no laptop needed):** see **[DEPLOY.md](./DEPLOY.md)** for Railway, Render, Docker, or VPS setup. The bot runs with webhooks + Anthropic API + direct Supabase upload.

**Local always-on** (Raspberry Pi, home server):

```bash
npm install -g pm2
pm2 start bot.mjs --name frank-bot
pm2 save
```

| Mode | Command | Needs laptop? |
|---|---|---|
| Cloud | Deploy with `.env.cloud.example` | No |
| Local polling | `npm start` | Yes (process must run) |
| Local PM2 | `pm2 start bot.mjs` | No (if on a Pi/VPS) |

## File map

| File | Purpose |
|---|---|
| `bot.mjs` | Telegram flow, buttons, session state |
| `claude-runner.mjs` | Shared `claude -p` spawner (Ollama / free CC / subscription) |
| `CLAUDE.md` | Local fallback story guide |
| `story-registry.mjs` | Reads Lawmee registry for next `lesson_number` |
| `guidelines.mjs` | Loads `CLAUDE.md` (+ quiz appendix when needed) |
| `generate.mjs` | Claude Code story generation (narrative, JSON, auto-fix) |
| `validate.mjs` | Full FRANK validation (port of your Python checks) |
| `upload-agent.mjs` | Spawns Claude Code + Ollama/free-CC sub-agents for upload |
| `lawmee-import.mjs` | Copies JSON to Lawmee `seed/`, normalizes image paths, runs `import-story.mjs` |
| `upload-cli.mjs` | Deterministic upload script the agent runs |
| `upload-supabase.mjs` | Direct Supabase upsert (cloud deploy, no Lawmee checkout) |
| `cloud-config.mjs` | Cloud vs local mode detection |
| `http-server.mjs` | Webhook + `/health` for cloud hosts |
| `DEPLOY.md` | Step-by-step cloud deployment guide |
| `Dockerfile` | Container image for Railway / Render / VPS |
| `supabase.mjs` | `lessonExists` checks only (import uses Lawmee `story-import/.env`) |
| `.claude/agents/uploader.md` | Sub-agent definition for upload tasks |
