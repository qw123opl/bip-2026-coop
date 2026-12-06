---
name: verify-bip
description: Drive the bip-2026-coop browser client against the local Vite page and game server. Use when a change touches joining a room, a second player, the touch stick, or the skill buttons and needs proof a user can see.
---

# Verify bip

The primary surface is the browser game at Vite. The game server is a WebSocket service behind that page. `npm test` covers the server without a browser. This skill drives the page.

Two stacks cannot share ports. Vite is fixed at `5173` and the dev server at `8787`. If either port is taken by a process this run did not start, stop. Do not drive that shared instance.

## Launch

From the repo root:

```bash
.cursor/skills/verify-bip/scripts/launch.sh
```

Ready means `http://127.0.0.1:8787/health` returns `ok` and `http://127.0.0.1:5173/` returns 200. The script waits for both. The log is `/tmp/verify-bip/dev.log`. The pid is `/tmp/verify-bip/server.pid`.

The dev command is `HOST=127.0.0.1 PORT=8787 npm run dev`. It needs `npm install` already done and Node 22. No seed data and no login.

Tear down with Cleanup. Do not leave the server up after the proof.

## Doctor

```bash
node .cursor/skills/verify-bip/scripts/drive.mjs doctor
```

It prints JSON. `health`, `vite`, and `ownedByThisRun` must all be true. Run this first when a page fails to connect.

## Drive

Chrome is headless, one process, a separate browser context per player so `localStorage` resume tokens do not collide. Viewport is 390 by 844. Handles are `#room-label`, `#count-label`, `#banner`, `#stick` (accessible name `移動搖桿`), `#stick-knob`, and `.skill[data-slot="1"]` (accessible name `技能 1`).

```bash
node .cursor/skills/verify-bip/scripts/drive.mjs two-players
node .cursor/skills/verify-bip/scripts/drive.mjs move
node .cursor/skills/verify-bip/scripts/drive.mjs skill
```

`two-players` opens two contexts on `http://127.0.0.1:5173/?room=VERIFY`. Each HUD must read `房間 VERIFY` and `2/4`.

## Evidence

Proof artifacts go to `/tmp/verify-bip/evidence/<feature>/`. Cleanup does not delete that directory.

A proof exercises the page, then records the HUD text and a screenshot. For two players, record both pages. A single final screenshot without the HUD JSON is not enough. Do not call `startGameServer` from a unit test and call that the browser proof.

There is no dry-run mode. The page opens a real WebSocket to the dev server.

## Cleanup

```bash
.cursor/skills/verify-bip/scripts/cleanup.sh
```

That kills the server process group and the Chrome pid stored under `/tmp/verify-bip`. It does not delete `/tmp/verify-bip/evidence`.

## Helpers

- `.cursor/skills/verify-bip/scripts/launch.sh` starts the stack.
- `.cursor/skills/verify-bip/scripts/drive.mjs` is `doctor`, `two-players`, `move`, or `skill`.
- `.cursor/skills/verify-bip/scripts/cleanup.sh` stops those processes.

The feature map is `.cursor/skills/verify-bip/features/README.md`.
