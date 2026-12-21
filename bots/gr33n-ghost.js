// GR33N Ghost Bot for NodeMaster
// Runs externally against room code GR33N without modifying the game's code.

export default function createBot(api) {
  const GREETING_RE = /\b(hi|hey|yo|hello|sup|hiya|hola|wsg|what'?s up|greetings|heyo)\b/i;

  // Per-player map-visit tracker: forest -> mall -> forest
  const playerHistory = new Map();
  const lastPos = new Map();

  let spawned = false;
  let saidYo = false;
  let chasingId = null;
  let yoTimer = null;

  // Stay off-screen until triggered by Forest -> Mall -> Forest
  const ghost = {
    mapId: "forest",
    x: -9999,
    y: -9999,
    hx: -9999,
    hy: -9999,
    scale: 1,
  };

  function recordMap(clientId, mapId) {
    if (!clientId || !mapId) return;
    const hist = playerHistory.get(clientId) || [];
    if (hist[hist.length - 1] !== mapId) {
      hist.push(mapId);
      if (hist.length > 6) hist.shift();
      playerHistory.set(clientId, hist);
      api.log(`Player ${clientId.slice(0, 6)} moved to ${mapId} (${hist.join(" -> ")})`);

      // Check for Forest -> Mall -> Forest sequence
      const len = hist.length;
      if (
        !spawned &&
        len >= 3 &&
        hist[len - 3] === "forest" &&
        hist[len - 2] === "mall" &&
        hist[len - 1] === "forest"
      ) {
        triggerSpawn(clientId);
      }
    }
  }

  function triggerSpawn(triggerClientId) {
    spawned = true;
    saidYo = false;
    chasingId = null;
    ghost.mapId = "forest";
    ghost.x = 640;
    ghost.y = -40;
    ghost.hx = 695;
    ghost.hy = -46;
    api.log(`GR33N spawned in Forest (triggered by ${triggerClientId.slice(0, 6)})!`);

    // Wait 5 to 15 seconds, then say "Yo" in TTS
    const delayMs = 5000 + Math.floor(Math.random() * 10000);
    api.log(`Waiting ${(delayMs / 1000).toFixed(1)}s before saying "Yo"...`);
    yoTimer = setTimeout(() => {
      if (!spawned) return;
      saidYo = true;
      api.sayTts("Yo");
      api.log('GR33N said: "Yo"');
    }, delayMs);
  }

  function startChase(targetId, reason) {
    if (chasingId === targetId) return;
    chasingId = targetId;
    api.log(`GR33N is chasing ${targetId.slice(0, 6)} (reason: ${reason})!`);
    api.playSiren();
    api.sayTts("...");
  }

  return {
    roomCode: "GR33N",
    worldGroup: "forest",
    mode: "casual",
    mapId: "forest",

    onRoomJoined(players) {
      for (const p of players) {
        recordMap(p.clientId, p.mapId);
      }
    },

    onPlayerJoined(player) {
      recordMap(player.clientId, player.mapId);
    },

    onPlayerLeft(clientId) {
      playerHistory.delete(clientId);
      lastPos.delete(clientId);
      if (chasingId === clientId) chasingId = null;
    },

    onPlayerState(player) {
      recordMap(player.clientId, player.mapId);

      // Detect if player is running away from GR33N after spawn
      const prev = lastPos.get(player.clientId);
      const now = Date.now();
      lastPos.set(player.clientId, { x: player.x, y: player.y, t: now, mapId: player.mapId });

      if (spawned && !chasingId && prev && player.mapId === "forest" && prev.mapId === "forest") {
        const dt = Math.max(0.02, (now - prev.t) / 1000);
        const speed = Math.hypot(player.x - prev.x, player.y - prev.y) / dt;
        const distNow = Math.hypot(player.x - ghost.x, player.y - ghost.y);
        const distPrev = Math.hypot(prev.x - ghost.x, prev.y - ghost.y);
        if (speed > 260 && distNow > distPrev + 8 && distNow < 900) {
          startChase(player.clientId, "running away");
        }
      }
    },

    onTts(msg) {
      if (!spawned || !saidYo || chasingId) return;
      const text = String(msg.text || "").trim();
      if (GREETING_RE.test(text) && msg.clientId) {
        startChase(msg.clientId, `greeting: "${text}"`);
      }
    },

    onTick(players) {
      if (!spawned) {
        api.sendState(ghost);
        return;
      }

      const target = chasingId ? players.get(chasingId) : null;
      if (target && target.mapId === "forest") {
        const dx = target.x - ghost.x;
        const dy = target.y - ghost.y;
        const dist = Math.hypot(dx, dy) || 1;

        // Fast eerie chase
        const step = 11.5;
        ghost.x += (dx / dist) * Math.min(step, dist);
        ghost.y += (dy / dist) * Math.min(step, dist);
        ghost.hx = ghost.x + (dx / dist) * 52;
        ghost.hy = ghost.y + (dy / dist) * 52;

        if (dist < 55) {
          api.log(`GR33N CAUGHT ${target.name || target.clientId}!`);
          api.sayTts("CAUGHT YOU");
          chasingId = null;
          // Reset back to waiting off-screen
          spawned = false;
          saidYo = false;
          ghost.x = -9999;
          ghost.y = -9999;
          ghost.hx = -9999;
          ghost.hy = -9999;
        }
      }

      api.sendState(ghost);
    },

    onStop() {
      if (yoTimer) clearTimeout(yoTimer);
    },
  };
}
