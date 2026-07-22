// upload-health.mjs — probe Ollama and free CC gateway before upload attempts.

export async function checkOllama(url = "http://localhost:11434") {
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/api/tags`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    const data = await res.json();
    const models = (data.models ?? []).map((m) => m.name);
    return { ok: true, detail: models.length ? models.join(", ") : "no models" };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}

export async function checkGateway(url) {
  if (!url?.trim()) return { ok: false, detail: "not configured" };
  try {
    const res = await fetch(url.replace(/\/$/, ""), {
      method: "GET",
      signal: AbortSignal.timeout(4000),
    });
    // Gateway may return 404/405 but still be reachable
    return { ok: true, detail: `reachable (HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}

export async function uploadHealthReport() {
  const ollamaUrl = process.env.UPLOAD_OLLAMA_URL ?? "http://localhost:11434";
  const gatewayUrl = process.env.UPLOAD_ORCHESTRATOR_URL?.trim() || "";
  const [ollama, gateway] = await Promise.all([
    checkOllama(ollamaUrl),
    checkGateway(gatewayUrl),
  ]);
  return { ollama, gateway, ollamaUrl, gatewayUrl };
}
