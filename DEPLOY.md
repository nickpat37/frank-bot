# Deploy FRANK Bot without your laptop

Run the bot on a small cloud server so Telegram keeps working when your Mac is closed.

## What changed

| Local (laptop) | Cloud (always-on) |
|---|---|
| `bot.start()` long polling | Webhook on `PUBLIC_URL` |
| Claude Code CLI (`claude -p`) | Anthropic API (`GENERATION_BACKEND=api`) |
| Lawmee `import-story.mjs` on disk | Direct Supabase upsert (`UPLOAD_BACKEND=supabase`) |
| Mac paths in `.env` | Bundled `CLAUDE.md` + optional `seed/story-registry.json` |

Card images still need to be added separately in cloud mode (DB upsert only). Use Lawmee import locally if you need Storage image upload in one step.

## Quick start — Railway (recommended)

1. Fork or connect this repo to [Railway](https://railway.app).
2. Create a new service from the repo (uses `Dockerfile` + `railway.toml`).
3. Add environment variables from `.env.cloud.example`:
   - `TELEGRAM_BOT_TOKEN` — from @BotFather
   - `ANTHROPIC_API_KEY` — from console.anthropic.com
   - `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE`
   - `ALLOWED_USER_IDS` — your Telegram ID from @userinfobot
   - `PUBLIC_URL` — Railway's public URL (e.g. `https://frank-bot-production.up.railway.app`)
4. Deploy. Railway sets `PORT` automatically.
5. Open `https://YOUR-URL/health` — should return `{"ok":true,...}`.
6. Message your bot on Telegram — `/health` should report PASS.

## Quick start — Docker (any VPS)

```bash
cp .env.cloud.example .env
# edit .env — set PUBLIC_URL to your server's https URL

docker compose up -d --build
```

For a bare VPS without Docker:

```bash
npm ci --omit=dev
cp .env.cloud.example .env   # fill in values
node bot.mjs
```

Use PM2 or systemd to keep it running:

```bash
npm install -g pm2
pm2 start bot.mjs --name frank-bot
pm2 save && pm2 startup
```

## Quick start — Render

1. New **Web Service** → connect repo.
2. Render reads `render.yaml` (Docker runtime).
3. Set the secret env vars in the dashboard.
4. Set `PUBLIC_URL` to your Render URL (`https://frank-bot.onrender.com`).

## Environment reference

| Variable | Cloud value | Purpose |
|---|---|---|
| `DEPLOY_MODE` | `cloud` | Enables cloud defaults |
| `BOT_MODE` | `webhook` | Telegram pushes updates (no polling) |
| `PUBLIC_URL` | `https://...` | Webhook registration URL |
| `PORT` | `8080` | HTTP server (set by host) |
| `GENERATION_BACKEND` | `api` | No `claude` CLI needed |
| `ANTHROPIC_API_KEY` | `sk-ant-...` | Story generation |
| `UPLOAD_BACKEND` | `supabase` | Direct DB upsert |
| `WEBHOOK_SECRET` | optional | Extra webhook auth header |

## Health checks

- **HTTP:** `GET /health` — used by Railway, Render, Docker `HEALTHCHECK`
- **Telegram:** `/health` — tests generation + Supabase from inside the bot

## Local dev vs cloud

Keep using your laptop for development:

```bash
cp .env.example .env
npm start   # polling + Claude Code
```

Switch to cloud config only on the server (`.env.cloud.example`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Bot doesn't respond | Check `PUBLIC_URL` matches your live HTTPS URL; redeploy after changing it |
| `401` on generation | Set `ANTHROPIC_API_KEY`; ensure `GENERATION_BACKEND=api` |
| Upload fails | Set `UPLOAD_BACKEND=supabase`; verify `SUPABASE_SERVICE_ROLE` |
| "Sorry, this bot is private" | Add your ID to `ALLOWED_USER_IDS` |
| Webhook conflicts | Only one instance per bot token — stop local `npm start` before deploying cloud |

## Cost estimate

- **Railway / Render free tier:** enough for personal use (bot idle most of the time).
- **Anthropic API:** pay per story generated (~$0.50–2 per full story depending on models).
- **Supabase:** free tier covers lesson storage.
