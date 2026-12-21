# NodeMaster

Import a `.js` bot script and run it externally against your **Spherical Monke** game server without touching a single line of the game's code.

## Quick Start

```bash
npm install
npm start
```

Then open **http://localhost:3456** in your browser:

1. Import `bots/gr33n-ghost.js` (or click **Load gr33n-ghost.js**).
2. Enter your published game URL (e.g. `https://your-game.replit.app`).
3. Enter your ghost account's **Username** (e.g. `GR33N`) and **Password** at runtime (never hardcoded in the repo).
4. Click **RUN ON GAME**.

## Included Bot: `bots/gr33n-ghost.js`

- Connects to room code **GR33N** on the **Forest** map.
- Watches players in the room: when a player goes **Forest -> Mall -> Forest**, **GR33N** spawns in Forest.
- Waits **5–15 seconds**, then says `"Yo"` in TTS.
- If a player responds with any greeting in TTS **or** starts running away, **GR33N** triggers a creepy siren and chases them across Forest.
- Nothing happens if a player closes their tab.
- *Note:* Because this bot runs completely outside the game's code via the standard multiplayer WebSocket, it cannot remotely close another player's browser tab or kick them from the server — when it catches a player, it logs the catch and announces it in TTS.
