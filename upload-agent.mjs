// upload-agent.mjs — upload with fallback: Ollama → free CC → subscription → direct Supabase.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { buildClaudeEnv, runClaude, ROOT, truthy } from "./claude-runner.mjs";
import { checkGateway, checkOllama } from "./upload-health.mjs";
import { lessonExists } from "./supabase.mjs";
import { uploadViaLawmeeImport } from "./lawmee-import.mjs";
import { uploadViaSupabase } from "./upload-supabase.mjs";
import { lawmeeImportAvailable, uploadBackend } from "./cloud-config.mjs";

const PENDING_DIR = path.join(ROOT, "pending");
const AGENT_TIMEOUT_MS = Number(process.env.UPLOAD_AGENT_TIMEOUT_MS ?? 20_000);

export async function uploadViaAgent(lesson) {
  const backend = uploadBackend();

  if (backend === "supabase") {
    return uploadDirect(lesson);
  }

  if (backend === "direct") {
    return uploadDirect(lesson);
  }

  await fs.mkdir(PENDING_DIR, { recursive: true });
  const slug = lesson.story.slug;
  const jsonPath = path.join(PENDING_DIR, `${slug}.json`);
  await fs.writeFile(jsonPath, JSON.stringify(lesson, null, 2), "utf8");

  if (backend === "claude-code") {
    return tryClaudeUpload(jsonPath, slug, pickClaudeModeFromEnv());
  }

  // auto: try available agent backends, then fall back to direct
  const modes = await buildAutoModes();
  const errors = [];

  for (const mode of modes) {
    try {
      return await tryClaudeUpload(jsonPath, slug, mode);
    } catch (err) {
      errors.push(`${mode.label}: ${err.message}`);
    }
  }

  if (!truthy(process.env.UPLOAD_FALLBACK_DIRECT)) {
    throw new Error(
      "All upload agents failed and direct fallback is disabled.\n" + errors.join("\n")
    );
  }

  try {
    const res = await runUploadCli(jsonPath);
    return { ...res, via: "direct (fallback)", tried: errors };
  } catch (err) {
    throw new Error(
      "All upload methods failed:\n" +
        [...errors, `direct: ${err.message}`].join("\n")
    );
  }
}

async function buildAutoModes() {
  const ollamaUrl = process.env.UPLOAD_OLLAMA_URL ?? "http://localhost:11434";
  const gatewayUrl = process.env.UPLOAD_ORCHESTRATOR_URL?.trim() || "";
  const ollamaModel = process.env.UPLOAD_SUBAGENT_MODEL ?? "gemma4:latest";
  const orchestratorModel = process.env.UPLOAD_ORCHESTRATOR_MODEL ?? "haiku";

  const [ollama, gateway] = await Promise.all([
    truthy(process.env.UPLOAD_USE_OLLAMA) ? checkOllama(ollamaUrl) : { ok: false },
    gatewayUrl ? checkGateway(gatewayUrl) : { ok: false },
  ]);

  const modes = [];
  if (ollama.ok) {
    modes.push({
      label: "ollama",
      model: ollamaModel,
      env: buildClaudeEnv({ useOllama: true, ollamaUrl, ollamaModel }),
    });
  }
  if (gateway.ok) {
    modes.push({
      label: "free-cc",
      model: orchestratorModel,
      env: buildClaudeEnv({ gatewayUrl }),
    });
  }
  // Subscription Claude is slow for a simple bash command — skip in auto, use direct fallback instead.
  return modes;
}

function pickClaudeModeFromEnv() {
  if (truthy(process.env.UPLOAD_USE_OLLAMA)) {
    return {
      label: "ollama",
      model: process.env.UPLOAD_SUBAGENT_MODEL ?? "gemma4:latest",
      env: buildClaudeEnv({
        useOllama: true,
        ollamaUrl: process.env.UPLOAD_OLLAMA_URL ?? "http://localhost:11434",
        ollamaModel: process.env.UPLOAD_SUBAGENT_MODEL ?? "gemma4:latest",
      }),
    };
  }
  const gatewayUrl = process.env.UPLOAD_ORCHESTRATOR_URL?.trim();
  if (gatewayUrl) {
    return {
      label: "free-cc",
      model: process.env.UPLOAD_ORCHESTRATOR_MODEL ?? "haiku",
      env: buildClaudeEnv({ gatewayUrl }),
    };
  }
  return {
    label: "subscription",
    model: process.env.UPLOAD_ORCHESTRATOR_MODEL ?? "haiku",
    env: buildClaudeEnv({}),
  };
}

async function tryClaudeUpload(jsonPath, slug, mode) {
  const prompt = [
    `Upload a FRANK lesson to Supabase.`,
    `Run exactly: node upload-cli.mjs ${jsonPath}`,
    `Return ONLY the single JSON line from stdout (fields: ok, action, slug, title).`,
    `Slug: ${slug}`,
  ].join("\n");

  const stdout = await runClaude(prompt, {
    model: mode.model,
    env: mode.env,
    timeoutMs: AGENT_TIMEOUT_MS,
    allowedTools: "Bash",
    systemPrompt: "You run shell commands and return their stdout. No commentary.",
  });

  const parsed = extractResultJson(stdout);
  if (!parsed?.ok) {
    throw new Error(parsed?.error ?? (stdout.slice(0, 300) || "agent returned no result"));
  }

  return {
    action: parsed.action,
    slug: parsed.slug,
    title: parsed.title,
    via: `claude-code (${mode.label})`,
  };
}

function runUploadCli(jsonPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["upload-cli.mjs", jsonPath], {
      cwd: ROOT,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("direct upload timed out"));
    }, Number(process.env.LAWMEE_IMPORT_TIMEOUT_MS ?? 120_000));

    child.on("close", (code) => {
      clearTimeout(timer);
      const line = (stdout.trim() || stderr.trim()).split("\n").pop();
      try {
        const parsed = JSON.parse(line);
        if (code !== 0 || !parsed.ok) {
          reject(new Error(parsed.error ?? `upload-cli exited ${code}`));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new Error(stderr.trim() || stdout.trim() || `upload-cli exited ${code}`));
      }
    });
  });
}

async function uploadDirect(lesson) {
  const existing = await lessonExists(lesson.story.slug);
  const result = lawmeeImportAvailable()
    ? await uploadViaLawmeeImport(lesson)
    : await uploadViaSupabase(lesson);
  return {
    action: existing ? "updated" : "created",
    slug: result.slug,
    title: result.title,
    via: result.via,
  };
}

function extractResultJson(text) {
  const lines = text.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith("{")) continue;
    try {
      const obj = JSON.parse(lines[i]);
      if ("ok" in obj) return obj;
    } catch { /* try previous line */ }
  }
  const match = text.match(/\{[^{}]*"ok"\s*:\s*(true|false)[^{}]*\}/);
  if (match) {
    try { return JSON.parse(match[0]); } catch { /* fall through */ }
  }
  return null;
}
