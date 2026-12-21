import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3456);

const sseClients = new Set();
let activeSession = null;

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

function log(message) {
  const line = `[${new Date().toLocaleTimeString()}] ${message}`;
  console.log(line);
  broadcast("log", { line });
}

function stopActiveBot() {
  if (!activeSession) return;
  try {
    activeSession.bot?.onStop?.();
  } catch {}
  if (activeSession.tickTimer) clearInterval(activeSession.tickTimer);
  try {
    activeSession.ws?.close();
  } catch {}
  activeSession = null;
  broadcast("status", { running: false });
  log("Bot stopped.");
}

function loadBotFactory(code) {
  const transformed = code.replace(/export\s+default\s+/, "module.exports = ");
  const sandbox = {
    module: { exports: null },
    exports: {},
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Math,
    Date,
    Map,
    Set,
    RegExp,
  };
  vm.runInNewContext(transformed, sandbox, { timeout: 2000 });
  if (typeof sandbox.module.exports !== "function") {
    throw new Error("Bot file must export a default function: export default function createBot(api) { ... }");
  }
  return sandbox.module.exports;
}

function extractCookieHeader(headers) {
  let rawList = [];
  if (typeof headers.getSetCookie === "function") {
    rawList = headers.getSetCookie();
  } else {
    const single = headers.get("set-cookie");
    if (single) {
      // Split combined Set-Cookie header while preserving Expires=Mon, 21 Dec ... commas
      rawList = single.split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
    }
  }
  const pairs = rawList
    .map((entry) => entry.split(";")[0].trim())
    .filter(Boolean);
  return pairs.join("; ");
}

async function startBot({ gameUrl, username, password, roomCode, code }) {
  stopActiveBot();

  const baseUrl = gameUrl.replace(/\/+$/, "");
  log(`Logging in as ${username} at ${baseUrl}...`);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!loginRes.ok) {
    const errText = await loginRes.text().catch(() => "");
    throw new Error(`Login failed (${loginRes.status}): ${errText || "check username/password"}`);
  }

  const cookie = extractCookieHeader(loginRes.headers);
  if (!cookie) throw new Error("No session cookie returned from login.");
  const cookieNames = cookie.split("; ").map((p) => p.split("=")[0]).join(", ");
  log(`Logged in! Got cookies: ${cookieNames}`);

  const factory = loadBotFactory(code);
  const wsUrl = baseUrl.replace(/^http/, "ws") + "/api/ws";
  const ws = new WebSocket(wsUrl, {
    headers: {
      Cookie: cookie,
      Origin: baseUrl,
    },
  });

  const players = new Map();
  const api = {
    log,
    playSiren() {
      broadcast("siren", { at: Date.now() });
    },
    sayTts(text) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "tts_say", text: String(text) }));
      }
    },
    sendState(st) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: "state",
            mapId: st.mapId || "forest",
            x: Number(st.x || 0),
            y: Number(st.y || 0),
            hx: Number(st.hx ?? st.x ?? 0),
            hy: Number(st.hy ?? st.y ?? 0),
            tilt: Number(st.tilt || 0),
            squash: Number(st.squash || 1),
            scale: Number(st.scale || 1),
          })
        );
      }
    },
  };

  const bot = factory(api);
  const targetRoom = (roomCode || bot.roomCode || "GR33N").trim().toUpperCase();

  activeSession = { ws, bot, tickTimer: null };
  broadcast("status", { running: true, roomCode: targetRoom, username });

  ws.on("unexpected-response", (_req, res) => {
    log(`WebSocket rejected with HTTP ${res.statusCode} ${res.statusMessage || ""}`);
  });

  ws.on("open", () => {
    log(`Connected to WebSocket! Joining code ${targetRoom}...`);
    ws.send(
      JSON.stringify({
        type: "join_code",
        code: targetRoom,
        worldGroup: bot.worldGroup || "forest",
        mode: bot.mode || "casual",
        mapId: bot.mapId || "forest",
      })
    );
    activeSession.tickTimer = setInterval(() => {
      try {
        bot.onTick?.(players);
      } catch (err) {
        log(`Tick error: ${err.message}`);
      }
    }, 50);
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type === "room_joined") {
      log(`Joined room ${msg.code} (${(msg.players || []).length} other players).`);
      for (const p of msg.players || []) players.set(p.clientId, p);
      bot.onRoomJoined?.(msg.players || []);
    } else if (msg.type === "player_joined" && msg.player) {
      players.set(msg.player.clientId, msg.player);
      bot.onPlayerJoined?.(msg.player);
    } else if (msg.type === "player_left") {
      players.delete(msg.clientId);
      bot.onPlayerLeft?.(msg.clientId);
    } else if (msg.type === "player_state") {
      const merged = { ...(players.get(msg.clientId) || {}), ...msg };
      players.set(msg.clientId, merged);
      bot.onPlayerState?.(merged);
    } else if (msg.type === "tts_say") {
      bot.onTts?.(msg);
    } else if (msg.type === "room_error" || msg.type === "banned") {
      log(`Server error: ${msg.error || msg.type}`);
    }
  });

  ws.on("close", (code, reason) => {
    log(`WebSocket closed (code ${code}${reason ? ": " + String(reason) : ""}).`);
    stopActiveBot();
  });

  ws.on("error", (err) => {
    log(`WebSocket error: ${err.message}`);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    const html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }

  if (req.method === "GET" && req.url === "/bots/gr33n-ghost.js") {
    const code = fs.readFileSync(path.join(__dirname, "bots", "gr33n-ghost.js"), "utf8");
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
    res.end(code);
    return;
  }

  if (req.method === "GET" && req.url === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: status\ndata: ${JSON.stringify({ running: Boolean(activeSession) })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (req.method === "POST" && req.url === "/api/run") {
    try {
      const data = JSON.parse(await readBody(req));
      await startBot(data);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      log(`Error: ${err.message}`);
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/stop") {
    stopActiveBot();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`NodeMaster running at http://localhost:${PORT}`);
});
