// cloud-config.mjs — deployment mode detection and cloud-friendly defaults.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function truthy(v) {
  return ["1", "true", "yes"].includes((v ?? "").toLowerCase());
}

export function lawmeeImportAvailable() {
  const dir = process.env.LAWMEE_STORY_IMPORT_DIR?.trim();
  if (!dir) return false;
  return fs.existsSync(path.join(dir, "import-story.mjs"));
}

export function isCloudDeploy() {
  if (truthy(process.env.DEPLOY_MODE === "cloud" ? "true" : process.env.CLOUD_DEPLOY)) {
    return true;
  }
  if (process.env.DEPLOY_MODE === "local") return false;
  // Auto-detect: API generation without local Lawmee importer usually means cloud.
  const apiGen = (process.env.GENERATION_BACKEND ?? "").toLowerCase() === "api";
  return apiGen && !lawmeeImportAvailable();
}

export function botMode() {
  const mode = (process.env.BOT_MODE ?? "").toLowerCase();
  if (mode === "webhook" || mode === "polling") return mode;
  if (process.env.PUBLIC_URL?.trim()) return "webhook";
  return "polling";
}

export function uploadBackend() {
  const configured = (process.env.UPLOAD_BACKEND ?? "").toLowerCase();
  if (configured === "direct" || configured === "supabase") return "supabase";
  if (configured === "claude-code") return "claude-code";
  if (configured === "auto" || !configured) {
    return isCloudDeploy() || !lawmeeImportAvailable() ? "supabase" : "auto";
  }
  return configured;
}

export function generationBackend() {
  return process.env.GENERATION_BACKEND ?? (isCloudDeploy() ? "api" : "claude-code");
}

export function defaultStoryRegistryPath() {
  const bundled = path.join(ROOT, "seed", "story-registry.json");
  if (process.env.STORY_REGISTRY_PATH?.trim()) {
    return process.env.STORY_REGISTRY_PATH.trim();
  }
  return fs.existsSync(bundled) ? bundled : "";
}

export function validateStartupEnv({ botMode: mode } = {}) {
  const missing = [];
  for (const key of ["TELEGRAM_BOT_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE"]) {
    if (!process.env[key]?.trim()) missing.push(key);
  }

  const genBackend = generationBackend();
  if (genBackend === "api" && !process.env.ANTHROPIC_API_KEY?.trim()) {
    missing.push("ANTHROPIC_API_KEY");
  }

  if (mode === "webhook") {
    if (!process.env.PUBLIC_URL?.trim()) missing.push("PUBLIC_URL");
    if (!process.env.PORT?.trim()) process.env.PORT = "8080";
  }

  if (!process.env.ALLOWED_USER_IDS?.trim() && !process.env.ALLOWED_GROUP_IDS?.trim()) {
    console.warn(
      "WARNING: ALLOWED_USER_IDS is not set. Anyone who finds this bot can use your service_role key.",
    );
  }

  return missing;
}

export function startupSummary() {
  const cloud = isCloudDeploy();
  const mode = botMode();
  const lines = [
    `Deploy: ${cloud ? "cloud (no laptop required)" : "local"}`,
    `Bot transport: ${mode}`,
    `Generation: ${generationBackend()}`,
    `Upload: ${uploadBackend()}`,
    `Lawmee importer: ${lawmeeImportAvailable() ? "available" : "not configured (Supabase direct upload)"}`,
  ];
  if (mode === "webhook") {
    lines.push(`Webhook URL: ${process.env.PUBLIC_URL?.replace(/\/$/, "")}/telegram/webhook`);
    lines.push(`Health: GET /health on port ${process.env.PORT ?? "8080"}`);
  }
  return lines.join("\n");
}
