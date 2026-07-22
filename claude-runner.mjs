// claude-runner.mjs — shared Claude Code CLI spawner (Ollama / free CC gateway / subscription).
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function truthy(v) {
  return ["1", "true", "yes"].includes((v ?? "").toLowerCase());
}

export function buildClaudeEnv({
  useOllama = false,
  ollamaUrl = "http://localhost:11434",
  ollamaModel,
  gatewayUrl,
  gatewayToken = "freecc",
} = {}) {
  const env = { ...process.env };
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";

  if (useOllama) {
    // API key / claude.ai login take precedence over BASE_URL — must clear for Ollama.
    delete env.ANTHROPIC_API_KEY;
    env.ANTHROPIC_BASE_URL = ollamaUrl;
    env.ANTHROPIC_AUTH_TOKEN = "ollama";
    if (ollamaModel) {
      env.ANTHROPIC_MODEL = ollamaModel;
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL = ollamaModel;
    }
  } else if (gatewayUrl) {
    delete env.ANTHROPIC_API_KEY;
    env.ANTHROPIC_BASE_URL = gatewayUrl;
    env.ANTHROPIC_AUTH_TOKEN = gatewayToken;
  } else {
    // claude.ai OAuth — env overrides can break subscription auth (401).
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_BASE_URL;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }

  return env;
}

export function isClaudeAuthError(err) {
  const msg = err?.message ?? String(err);
  return /401|authenticate|authentication credentials|invalid.*credentials/i.test(msg);
}

export function runClaude(prompt, {
  model = "opus",
  env = process.env,
  timeoutMs = 120_000,
  systemPrompt,
  agents,
  allowedTools,
  cwd = ROOT,
  claudeBin = process.env.CLAUDE_CODE_BIN ?? "claude",
  signal,
} = {}) {
  const args = ["-p", "--output-format", "text", "--model", model];
  if (systemPrompt) args.push("--system-prompt", systemPrompt);
  if (agents) args.push("--agents", JSON.stringify(agents));
  if (allowedTools) args.push("--allowed-tools", allowedTools);
  // --add-dir is variadic and will swallow a trailing prompt unless separated by --
  args.push("--add-dir", cwd, "--", prompt);

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const child = spawn(claudeBin, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });

    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn(value);
    };

    const killChildTree = () => {
      if (!child.pid) return;
      try {
        if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        try { child.kill("SIGKILL"); } catch { /* already dead */ }
      }
    };

    const onAbort = () => {
      killChildTree();
      finish(reject, abortError());
    };

    const timer = setTimeout(() => {
      killChildTree();
      finish(reject, new Error(`Claude Code timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });

    child.on("close", (code) => {
      if (settled || signal?.aborted) {
        if (!settled && signal?.aborted) finish(reject, abortError());
        return;
      }
      if (code !== 0) {
        const detail = stderr.trim() || stdout.trim() || `claude exited ${code}`;
        finish(reject, new Error(detail));
        return;
      }
      finish(resolve, stdout.trim());
    });

    child.on("error", (err) => {
      if (signal?.aborted) {
        if (!settled) finish(reject, abortError());
        return;
      }
      finish(reject, err);
    });
  });
}

function abortError() {
  const err = new Error("Cancelled");
  err.name = "AbortError";
  return err;
}
