// bot.mjs — FRANK Story Bot
//
// Story flow (V3: three agents, two phases):
//   /new -> Story/Quiz -> topic -> idea
//   STORY: Agent 1 (architect) -> Agent 2 (writer) -> narrative outline
//          -> [Approve / Revise / Cancel]
//          -> Agent 3 (translator) -> JSON -> validate (auto-fix loop, max 2 retries)
//          -> summary + report + .json file -> [Upload / Revise / Regenerate / Cancel]
//   QUIZ:  skips the narrative phase, goes straight to JSON.
//
// You can also send any .json file: it gets validated and offered for upload.

import "dotenv/config";
import { Bot, InlineKeyboard, InputFile } from "grammy";
import { generateNarrative, generateJson, fixJson } from "./generate.mjs";
import { validateLesson, lessonSummary } from "./validate.mjs";
import { lessonExists } from "./supabase.mjs";
import { registryHintForSlug } from "./story-registry.mjs";
import { uploadViaAgent } from "./upload-agent.mjs";
import { uploadHealthReport } from "./upload-health.mjs";
import { formatNarrativeForTelegram, splitTelegramHtml } from "./narrative-format.mjs";
import { buildClaudeEnv, runClaude, truthy } from "./claude-runner.mjs";
import {
  botMode,
  generationBackend,
  startupSummary,
  uploadBackend,
  validateStartupEnv,
} from "./cloud-config.mjs";
import { createBotServer } from "./http-server.mjs";

const missing = validateStartupEnv({ botMode: botMode() });
if (missing.length) {
  console.error(`Missing env vars: ${missing.join(", ")} (see .env.cloud.example)`);
  process.exit(1);
}

const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN);

function chatFrom(ctx) {
  return ctx.chat ?? ctx.callbackQuery?.message?.chat;
}

function isGroupChat(ctx) {
  const t = chatFrom(ctx)?.type;
  return t === "group" || t === "supergroup";
}

/** Per-user sessions in groups — avoids cross-user state clashes. */
function sessionKey(ctx) {
  const chat = chatFrom(ctx);
  const userId = ctx.from?.id;
  if (!chat?.id) return "unknown";
  if (isGroupChat(ctx) && userId) return `${chat.id}:${userId}`;
  return String(chat.id);
}

function resetSession(ctx) {
  sessions.set(sessionKey(ctx), { step: "idle" });
}

function isReplyToBot(ctx) {
  const reply = ctx.message?.reply_to_message;
  return reply?.from?.is_bot === true && reply.from.id === ctx.me.id;
}

/** In groups Telegram privacy mode hides plain text — force-reply + reply-to-bot required. */
function forceReplyMarkup() {
  return { force_reply: true };
}

function incomingText(ctx) {
  let text = ctx.message?.text ?? "";
  const u = ctx.me?.username;
  if (u) text = text.replace(new RegExp(`@${u}\\b`, "gi"), "").trim();
  return text;
}

function groupTextHint(ctx) {
  if (!isGroupChat(ctx)) return "";
  const u = ctx.me?.username;
  return u
    ? `\n\n(Remember: Reply to this message)`
    : "\n\n(Remember: Reply to this message)";
}

async function promptForIdea(ctx, s) {
  const body =
    `<b>Type: ${s.lessonType} | Topic: ${s.topic}</b>\n\n` +
    "Describe the idea in one message.\n" +
    'e.g. "A freelancer delivers a website but the client refuses to pay - teach breach and remedies."' +
    groupTextHint(ctx);

  const msg = isGroupChat(ctx)
    ? await ctx.reply(body, { parse_mode: "HTML", reply_markup: forceReplyMarkup() })
    : await ctx.reply(body, { parse_mode: "HTML" });
  s.promptMessageId = msg.message_id;
  return msg;
}

async function promptForFeedback(ctx, s, label, example) {
  const body = `${label}\n${example}${groupTextHint(ctx)}`;
  const msg = isGroupChat(ctx)
    ? await ctx.reply(body, { reply_markup: forceReplyMarkup() })
    : await ctx.reply(body);
  s.promptMessageId = msg.message_id;
  return msg;
}

// The bot holds a service_role key — restrict who can use it.
const ALLOWED = (process.env.ALLOWED_USER_IDS ?? "")
  .split(",").map((x) => x.trim()).filter(Boolean).map(Number);
const ALLOWED_GROUPS = (process.env.ALLOWED_GROUP_IDS ?? "")
  .split(",").map((x) => x.trim()).filter(Boolean).map(Number);

function isAllowedGroup(ctx) {
  const chatId = chatFrom(ctx)?.id;
  return chatId != null && ALLOWED_GROUPS.includes(Number(chatId));
}

bot.use(async (ctx, next) => {
  if (isAllowedGroup(ctx)) return next();
  if (ALLOWED.length && ctx.from && !ALLOWED.includes(ctx.from.id)) {
    return ctx.reply("Sorry, this bot is private.");
  }
  await next();
});

// ---- per-chat state ---------------------------------------------------------
// step: idle | choose_type | choose_topic | await_idea |
//       narrative_review | await_narrative_feedback |
//       json_review | await_json_feedback
const sessions = new Map();
const S = (ctx) => {
  const id = sessionKey(ctx);
  if (!sessions.has(id)) sessions.set(id, { step: "idle" });
  return sessions.get(id);
};

const AWAIT_TEXT = new Set(["await_idea", "await_narrative_feedback", "await_json_feedback"]);

const TOPICS = ["Contract Law", "Constitutional Law", "Criminal Law", "Tort Law", "Other"];
const MAX_FIX_ATTEMPTS = 2;
const CANCEL_KB = () => new InlineKeyboard().text("Cancel", "gen:cancel");
const HEALTH_TEST_SLUG = "__health_check__";

function beginGeneration(s) {
  s.abortController?.abort();
  s.abortController = new AbortController();
  s.genId = (s.genId ?? 0) + 1;
  return { signal: s.abortController.signal, genId: s.genId };
}

function isActiveGeneration(s, genId) {
  return s.genId === genId && s.generating !== null;
}

function endGeneration(s, genId) {
  if (s.genId !== genId) return;
  s.generating = null;
  s.abortController = null;
}

function cancelGeneration(s) {
  if (!s.generating) return false;
  // Bust genId first so any in-flight completion is ignored even if Claude keeps running.
  s.genId = (s.genId ?? 0) + 1;
  s.abortController?.abort();
  s.abortController = null;
  s.generating = null;
  s.step = "await_idea";
  return true;
}

function generationHealthEnv() {
  return buildClaudeEnv({
    useOllama: truthy(process.env.GENERATION_USE_OLLAMA),
    ollamaUrl: process.env.GENERATION_OLLAMA_URL ?? "http://localhost:11434",
    ollamaModel: process.env.GENERATION_OLLAMA_MODEL ?? "gemma4:latest",
    gatewayUrl: process.env.GENERATION_GATEWAY_URL?.trim() || undefined,
  });
}

function generationHealthModel() {
  if (truthy(process.env.GENERATION_USE_OLLAMA)) {
    return process.env.GENERATION_OLLAMA_MODEL ?? "gemma4:latest";
  }
  return process.env.GENERATION_FIX_MODEL ?? "sonnet";
}

async function checkGenerationHealth() {
  if (generationBackend() === "api") {
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    return {
      ok: Boolean(key),
      detail: key ? "ANTHROPIC_API_KEY configured" : "ANTHROPIC_API_KEY missing",
    };
  }

  const t0 = Date.now();
  try {
    const out = await runClaude("Reply with exactly: OK", {
      model: generationHealthModel(),
      env: generationHealthEnv(),
      timeoutMs: 20_000,
    });
    const ms = Date.now() - t0;
    const ok = out.trim().toUpperCase().includes("OK");
    return {
      ok,
      detail: ok ? `OK in ${ms}ms` : `unexpected response: ${out.slice(0, 60)}`,
    };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}

async function checkSupabaseHealth() {
  const t0 = Date.now();
  try {
    await lessonExists(HEALTH_TEST_SLUG);
    return { ok: true, detail: `OK in ${Date.now() - t0}ms` };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}

// ---- commands -----------------------------------------------------------------
bot.command("start", (ctx) =>
  ctx.reply(
    "FRANK Story Bot\n\n" +
      "/new - create a story or quiz with AI\n" +
      "/idea <text> - send your story idea (works in groups)\n" +
      "/health - quick dependency health check\n" +
      "/whoami - show your Telegram user ID (for access setup)\n" +
      "Send a .json file - validate + upload an existing lesson\n" +
      "/cancel - abort the current flow" +
      (isGroupChat(ctx)
        ? "\n\nGroup tip: reply to the bot's prompts, @mention the bot, or use /idea."
        : "")
  )
);

bot.command("whoami", (ctx) => {
  const chat = chatFrom(ctx);
  const lines = [`Your user ID: ${ctx.from?.id ?? "?"}`];
  if (chat?.id) lines.push(`Chat ID: ${chat.id} (${chat.type ?? "?"})`);
  if (isGroupChat(ctx)) {
    lines.push("", "Share your user ID to be added to ALLOWED_USER_IDS,");
    lines.push("or share this chat ID for ALLOWED_GROUP_IDS (whole group access).");
  }
  return ctx.reply(lines.join("\n"));
});

bot.command("health", async (ctx) => {
  await ctx.reply("Running health checks...");
  const [generation, supabase] = await Promise.all([
    checkGenerationHealth(),
    checkSupabaseHealth(),
  ]);

  const lines = [
    "Health check:",
    `- Generation: ${generation.ok ? "PASS" : "FAIL"} — ${generation.detail}`,
    `- Supabase: ${supabase.ok ? "PASS" : "FAIL"} — ${supabase.detail}`,
  ];
  if (!generation.ok) {
    lines.push("- Hint: auth/quota issues often show 401/403/429 in the message above.");
  }
  await ctx.reply(lines.join("\n"));
});

bot.command("cancel", (ctx) => {
  const s = S(ctx);
  if (cancelGeneration(s)) {
    return ctx.reply("Cancelled successfully!");
  }
  resetSession(ctx);
  return ctx.reply("Cancelled. /new to start again.");
});

bot.command("idea", async (ctx) => {
  const s = S(ctx);
  const text = incomingText(ctx).replace(/^\/idea(?:@\w+)?\b\s*/i, "").trim();
  if (s.step !== "await_idea") {
    return ctx.reply("Start with /new first, pick type + topic, then send your idea.");
  }
  if (!text) {
    return ctx.reply('Usage: /idea your story concept\n\ne.g. /idea A tenant breaks a lease early — teach contract remedies.');
  }
  s.idea = text;
  if (s.lessonType === "story") return runNarrative(ctx, s, {});
  return runJsonGeneration(ctx, s, {});
});

bot.command("new", (ctx) => {
  sessions.set(sessionKey(ctx), { step: "choose_type", ownerId: ctx.from?.id });
  const kb = new InlineKeyboard().text("Story", "type:story").text("Quiz", "type:quiz");
  return ctx.reply("What are you gonna teach Frank?", { reply_markup: kb });
});

// ---- inline buttons -------------------------------------------------------------
bot.callbackQuery(/^type:(story|quiz)$/, async (ctx) => {
  const s = S(ctx);
  s.lessonType = ctx.match[1];
  s.step = "choose_topic";
  const kb = new InlineKeyboard();
  TOPICS.forEach((t, i) => { kb.text(t, `topic:${i}`); if (i % 2 === 1) kb.row(); });
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(`Type: ${s.lessonType}\n\nAnd the topic is...:`, { reply_markup: kb });
});

bot.callbackQuery(/^topic:(\d)$/, async (ctx) => {
  const s = S(ctx);
  s.topic = TOPICS[Number(ctx.match[1])];
  s.step = "await_idea";
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    `<b>Type: ${s.lessonType} | Topic: ${s.topic}</b>\n\n` +
      (isGroupChat(ctx)
        ? "Check the message below — reply there with your idea."
        : "Describe the idea in one message.\n" +
          'e.g. "A freelancer delivers a website but the client refuses to pay - teach breach and remedies."'),
    { parse_mode: "HTML" }
  );
  if (isGroupChat(ctx)) await promptForIdea(ctx, s);
});

// Narrative approval (stories)
bot.callbackQuery("narr:approve", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery();
  if (!s.narrative) return ctx.reply("No narrative on file. /new to start.");
  await runJsonGeneration(ctx, s, {});
});

bot.callbackQuery("narr:revise", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery();
  s.step = "await_narrative_feedback";
  await promptForFeedback(ctx, s, "What should change in the narrative?", "");
});

// JSON review actions
bot.callbackQuery("json:upload", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery();
  if (!s.lesson) return ctx.reply("Nothing to upload. /new to start.");
  await ctx.reply("Uploading to the FRANK database...");
  try {
    const res = await uploadViaAgent(s.lesson);
    let viaLine = `via: ${res.via}`;
    if (res.tried?.length) {
      viaLine += "\n(skipped: " + res.tried.map((t) => t.split(":")[0]).join(", ") + ")";
    }
    await ctx.reply(
      `Done - ${res.action === "updated" ? "updated existing" : "created new"} lesson: ${res.title}\n` +
        `slug: ${res.slug}\n` +
        viaLine + "\n\n" +
        "Next steps:\n" +
        "- Generate/add card images and run import-story.mjs with the images folder if you want art\n" +
        "- If this used a brand-new topic value, run the SQL UPDATE/seed in Supabase\n" +
        "- Check the carousel with npm run dev"
    );
    resetSession(ctx);
  } catch (err) {
    await ctx.reply(`Upload failed: ${err.message}`);
  }
});

bot.callbackQuery("json:revise", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery();
  if (!s.lesson) return ctx.reply("Nothing to revise. /new to start.");
  s.step = "await_json_feedback";
  await promptForFeedback(
    ctx,
    s,
    "What should change?",
    'e.g. "make the bad ending harsher", "add a node about deadlines"'
  );
});

bot.callbackQuery("json:regen", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery();
  if (!s.idea) return ctx.reply("No idea on file. /new to start.");
  await runJsonGeneration(ctx, s, { fresh: true });
});

bot.callbackQuery("gen:cancel", async (ctx) => {
  const s = S(ctx);
  await ctx.answerCallbackQuery({ text: "Cancelling…" });
  if (cancelGeneration(s)) {
    await ctx.reply("Cancelled successfully!");
  } else {
    await ctx.reply("Nothing running to cancel.");
  }
});

bot.callbackQuery("act:cancel", async (ctx) => {
  const s = S(ctx);
  cancelGeneration(s);
  await ctx.answerCallbackQuery();
  resetSession(ctx);
  await ctx.reply("Cancelled. /new to start again.");
});

// ---- text messages -----------------------------------------------------------------
bot.on("message:text", async (ctx) => {
  const s = S(ctx);
  const text = incomingText(ctx);

  if (AWAIT_TEXT.has(s.step)) {
    if (!text) {
      return ctx.reply("Send your text, or use /idea your story concept.");
    }
    if (s.step === "await_idea") {
      s.idea = text;
      if (s.lessonType === "story") return runNarrative(ctx, s, {});
      return runJsonGeneration(ctx, s, {});
    }
    if (s.step === "await_narrative_feedback") {
      return runNarrative(ctx, s, { feedback: text });
    }
    if (s.step === "await_json_feedback") {
      return runJsonGeneration(ctx, s, { feedback: text });
    }
  }

  if (isGroupChat(ctx) && isReplyToBot(ctx)) {
    return ctx.reply("Nothing to reply to right now. Run /new to start a story.");
  }

  if (!text) return;
  return ctx.reply("Use /new to create a lesson, or send a .json file to validate + upload.");
});

// ---- .json document uploads ----------------------------------------------------------
bot.on("message:document", async (ctx) => {
  const doc = ctx.message.document;
  if (!doc.file_name?.endsWith(".json")) return ctx.reply("Please send a .json file.");
  try {
    const file = await ctx.getFile();
    const url = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`;
    const res = await fetch(url);
    const data = JSON.parse(await res.text());
    const s = S(ctx);
    s.lesson = data;
    s.step = "json_review";
    await reviewLesson(ctx, s);
  } catch (err) {
    await ctx.reply(`Could not read that file: ${err.message}`);
  }
});

async function sendWritingStatus(ctx, phase) {
  const msg =
    phase === "architect"
      ? "Agent 1 — Legal architect: designing decision structure..."
      : phase === "writer"
        ? "Agent 2 — Writer: drafting card copy..."
        : "Writing narrative outline...";
  await ctx.reply(msg, { reply_markup: CANCEL_KB() });
}

// ---- phase runners ---------------------------------------------------------------------
async function runNarrative(ctx, s, { feedback }) {
  const { signal, genId } = beginGeneration(s);
  s.step = "generating_narrative";
  s.generating = "narrative";

  try {
    await sendWritingStatus(ctx, "architect");
    s.narrative = await generateNarrative({
      idea: s.idea,
      topic: s.topic,
      feedback: feedback ?? null,
      previousNarrative: feedback ? s.narrative : null,
      signal,
      onPhase: async (phase) => {
        if (!isActiveGeneration(s, genId)) return;
        if (phase === "writer") await sendWritingStatus(ctx, "writer");
      },
    });
    if (!isActiveGeneration(s, genId)) return;

    s.step = "narrative_review";
    const kb = new InlineKeyboard()
      .text("Approve → JSON", "narr:approve").row()
      .text("Revise", "narr:revise").text("Cancel", "act:cancel");
    const html = formatNarrativeForTelegram(s.narrative);
    for (const chunk of splitTelegramHtml(html)) {
      if (!isActiveGeneration(s, genId)) return;
      await ctx.reply(chunk, { parse_mode: "HTML" });
    }
    if (!isActiveGeneration(s, genId)) return;
    await ctx.reply("Approve this narrative?", { reply_markup: kb });
  } catch (err) {
    if (err.name === "AbortError" || signal.aborted) return;
    if (!isActiveGeneration(s, genId)) return;
    s.step = "idle";
    await ctx.reply(`Narrative generation failed: ${err.message}\n/new to try again.`);
  } finally {
    endGeneration(s, genId);
  }
}

async function runJsonGeneration(ctx, s, { feedback, fresh }) {
  await ctx.reply("Agent 3 — Translator: generating JSON... (10-30s)");
  try {
    s.lesson = await generateJson({
      idea: s.idea,
      topic: s.topic,
      lessonType: s.lessonType,
      narrative: s.narrative ?? null,
      feedback: fresh ? null : feedback ?? null,
      previousJson: fresh || !feedback ? null : s.lesson,
    });

    const narrative = s.lessonType === "story" ? s.narrative : null;

    // auto-fix loop: feed validator errors back to the model
    let result = validateLesson(s.lesson, { narrative });
    let attempts = 0;
    while (!result.ok && attempts < MAX_FIX_ATTEMPTS) {
      attempts++;
      await ctx.reply(`Validation failed (${result.errors.length} errors) - auto-fixing, attempt ${attempts}...`);
      s.lesson = await fixJson({ json: s.lesson, errors: result.errors });
      result = validateLesson(s.lesson, { narrative });
    }

    s.step = "json_review";
    await reviewLesson(ctx, s);
  } catch (err) {
    s.step = "idle";
    await ctx.reply(`Generation failed: ${err.message}\n/new to try again.`);
  }
}

async function reviewLesson(ctx, s) {
  const narrative = s.lessonType === "story" ? s.narrative : null;
  const { ok, errors, warnings } = validateLesson(s.lesson, { narrative });
  const slug = s.lesson?.story?.slug ?? "lesson";

  let report = ok ? "Validation PASSED" : "Validation FAILED";
  if (errors.length) report += "\n\nErrors:\n" + errors.map((e) => `- ${e}`).join("\n");
  if (warnings.length) report += "\n\nWarnings:\n" + warnings.map((w) => `- ${w}`).join("\n");

  await ctx.reply(lessonSummary(s.lesson).slice(0, 4000));
  await ctx.reply(report.slice(0, 4000));

  const regHint = registryHintForSlug(slug);
  if (regHint) await ctx.reply(regHint);

  // always hand back the JSON file so there's a local copy for the seed/ folder
  const buf = Buffer.from(JSON.stringify(s.lesson, null, 2), "utf-8");
  await ctx.replyWithDocument(new InputFile(buf, `${slug}.json`));

  if (ok) {
    try {
      const existing = await lessonExists(slug);
      if (existing) {
        await ctx.reply(`Note: slug "${slug}" already exists ("${existing.title}"). Uploading will UPDATE it.`);
      }
    } catch { /* non-fatal: lookup failure shouldn't block review */ }
  }

  const kb = new InlineKeyboard();
  if (ok) kb.text("Upload to Supabase", "json:upload").row();
  kb.text("Revise", "json:revise").text("Regenerate", "json:regen").row();
  kb.text("Cancel", "act:cancel");
  await ctx.reply(ok ? "Ready to upload?" : "Still failing - revise or regenerate:", { reply_markup: kb });
}

bot.catch((err) => console.error("Bot error:", err));

uploadHealthReport().then(({ ollama, gateway, ollamaUrl, gatewayUrl }) => {
  console.log("Upload backends:");
  console.log(`  Mode: ${uploadBackend()}`);
  console.log(`  Ollama (${ollamaUrl}): ${ollama.ok ? "OK — " + ollama.detail : "DOWN — " + ollama.detail}`);
  console.log(`  Free CC (${gatewayUrl || "not set"}): ${gateway.ok ? "OK — " + gateway.detail : "DOWN — " + gateway.detail}`);
  console.log(`  Direct fallback: ${process.env.UPLOAD_FALLBACK_DIRECT === "0" ? "disabled" : "enabled"}`);
});

console.log(startupSummary());

const mode = botMode();

async function healthPayload() {
  const [generation, supabase] = await Promise.all([
    checkGenerationHealth(),
    checkSupabaseHealth(),
  ]);
  return {
    mode,
    generation: generation.ok ? "ok" : "fail",
    supabase: supabase.ok ? "ok" : "fail",
  };
}

let httpServer = null;

async function shutdown(signal) {
  console.log(`Shutting down (${signal})...`);
  try {
    if (httpServer) await httpServer.stop();
    else await bot.stop();
  } catch (err) {
    console.error("Shutdown error:", err.message);
  }
  process.exit(0);
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => shutdown(sig));
}

if (mode === "webhook") {
  httpServer = createBotServer(bot, {
    port: Number(process.env.PORT ?? 8080),
    publicUrl: process.env.PUBLIC_URL.trim(),
    webhookSecret: process.env.WEBHOOK_SECRET?.trim() || undefined,
    onHealth: healthPayload,
  });
  await httpServer.start();
  console.log(`FRANK Story Bot running in webhook mode on port ${httpServer.port}.`);
} else {
  bot.start();
  console.log("FRANK Story Bot running in polling mode. Ctrl+C to stop.");
}
