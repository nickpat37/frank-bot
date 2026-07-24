// http-server.mjs — health checks and Telegram webhook endpoint for cloud deploys.
import { createServer } from "node:http";
import { webhookCallback } from "grammy";

export function createBotServer(bot, {
  port = Number(process.env.PORT ?? 8080),
  publicUrl,
  webhookSecret,
  onHealth,
} = {}) {
  const webhookPath = "/telegram/webhook";
  const handleWebhook = webhookCallback(bot, "std/http");

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      let body = { ok: true, service: "frank-bot" };
      if (onHealth) {
        try {
          body = { ...body, ...(await onHealth()) };
        } catch (err) {
          body = { ok: false, service: "frank-bot", error: err.message };
        }
      }
      const status = body.ok === false ? 503 : 200;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }

    if (req.method === "POST" && url.pathname === webhookPath) {
      if (webhookSecret) {
        const token = req.headers["x-telegram-bot-api-secret-token"];
        if (token !== webhookSecret) {
          res.writeHead(401).end("Unauthorized");
          return;
        }
      }
      await handleWebhook(req, res);
      return;
    }

    res.writeHead(404).end("Not found");
  });

  async function start() {
    await new Promise((resolve) => server.listen(port, resolve));
    const base = publicUrl.replace(/\/$/, "");
    await bot.api.setWebhook(`${base}${webhookPath}`, {
      secret_token: webhookSecret || undefined,
      drop_pending_updates: true,
    });
    return server;
  }

  async function stop() {
    await bot.api.deleteWebhook({ drop_pending_updates: false });
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  return { server, start, stop, webhookPath, port };
}
