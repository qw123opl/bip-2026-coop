---
name: verify-bip
description: Drive the bip-2026-coop browser game on the local Vite page and game server. Use when a change touches joining a room, a second player, the touch stick, or the skill buttons, or when a pull request needs a phone recording, frame-rate numbers, npm test, typecheck, gitleaks, or a temporary playtest URL.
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

Tear down with Cleanup before a playtest. The playtest uses the same ports.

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
node .cursor/skills/verify-bip/scripts/drive.mjs play
node .cursor/skills/verify-bip/scripts/drive.mjs fps
node .cursor/skills/verify-bip/scripts/drive.mjs combos
node .cursor/skills/verify-bip/scripts/drive.mjs cycle
node .cursor/skills/verify-bip/scripts/drive.mjs rifts
node .cursor/skills/verify-bip/scripts/drive.mjs beasts
node .cursor/skills/verify-bip/scripts/drive.mjs proof
```

`two-players` opens two contexts on `http://127.0.0.1:5173/?room=VERIFY`. Each HUD must read `房間 VERIFY` and `2/4`.

`play` opens `http://127.0.0.1:5173/?room=VERIFY&role=shatter`, waits for `房間 VERIFY` and `1/4`, drags the stick for 21 seconds, and writes a phone screenshot plus an mp4.

`move`, `skill`, and `play` send touch events. The stick and the skill button listen for pointer events.

## Evidence

Proof artifacts for the mapped features go to `/tmp/verify-bip/evidence/<feature>/`. `play` and `fps` also copy into `/opt/cursor/artifacts/`. Cleanup does not delete either directory.

A proof exercises the page, then records the HUD text and a screenshot. For two players, record both pages. A single final screenshot without the HUD JSON is not enough. Do not call `startGameServer` from a unit test and call that the browser proof.

`play` is the pull-request recording. It must show the stick knob away from the center, and the mp4 must be at least 20 seconds. The files are `/opt/cursor/artifacts/play-phone.png` and `/opt/cursor/artifacts/play-phone.mp4`.

There is no dry-run mode. The page opens a real WebSocket to the dev server.

## Checks

From the repo root, with the dev stack stopped so tests can bind their own port:

```bash
.cursor/skills/verify-bip/scripts/checks.sh
```

The script runs `npm test`, `npm run typecheck`, and `gitleaks detect --redact`. It prints `test=pass`, `typecheck=pass`, and `gitleaks=pass`. The first failure exits non-zero. `gitleaks` is downloaded to `/tmp/verify-bip/bin/` when it is missing. That directory is not part of the repo.

## Frame rate

```bash
node .cursor/skills/verify-bip/scripts/drive.mjs fps
```

Launch first. The command alternates a live game page and a blank WebGL-clear page, three times each, in one Chrome. Each sample is two seconds of `requestAnimationFrame`. It prints the two medians and writes `/opt/cursor/artifacts/fps.json` with every run, the range, `uptime`, the core count, and Chrome's CPU percent after each game sample.

SwiftShader often holds the blank page near 60. A game median near that blank median means the frame cap binds before the scene. Report both medians. A sample with fewer than 10 frames fails the command.

## Playtest

This path is a built client, `vite preview`, and a temporary Cloudflare tunnel. Stop Launch first.

```bash
node .cursor/skills/verify-bip/scripts/playtest.mjs
```

`--once` does one health check and exits. Without `--once` the process stays in the foreground until `close`. SIGINT and SIGTERM stop the game server, the tunnel, and preview before this process exits. The default length is 60 minutes. `PLAYTEST_MINUTES` changes it. The VM stops when the agent run ends, so a real playtest is this foreground process, rechecking every 5 minutes and appending a timestamped health line, until `close`.

The script builds the client, starts the game server on `127.0.0.1:8787`, starts `cloudflared tunnel --url http://127.0.0.1:5173`, then starts `vite preview` with `BIP_ALLOWED_HOSTS` set to that tunnel hostname and no other name. `client/vite.config.ts` maps that variable onto `preview.allowedHosts`. Vite still accepts `localhost` and any IP address. A different hostname gets 403.

It creates a four-character room by joining it, then writes three role URLs to the agent store file `playtest-url.txt`. The default path is `/cursor/stores/self/playtest-url.txt`. `PLAYTEST_STORE` overrides the path. The file looks like this:

```text
shatter=https://<host>/?room=<code>&role=shatter
ember=https://<host>/?room=<code>&role=ember
builder=https://<host>/?room=<code>&role=builder
page=200 ws=welcome
room=<code>
close=<ISO-8601>
```

Later health lines are `<ISO> page=<status> ws=<welcome|missing>`. Do not print the hostname, the URLs, or the welcome payload. The welcome payload contains a resume token. Stdout is only `page=`, `ws=`, `room=`, and `close=`. Never put this file, the URLs, or the token in a pull request, a commit, or a public message.

Health checks call `dns.resolve4` with DNS server `1.1.1.1`, then connect to that address. `dns.lookup` ignores `setServers` and uses the VM resolver, which may not know the tunnel name. Do not fall back to it. Retry resolve for 90 seconds. Wait until the log says `Registered tunnel connection` before the first lookup. The name can appear after cloudflared prints it. If the log says the tunnel was rate limited, stop and retry later. Do not open another tunnel in that same minute. `page` is the HTTPS status. `ws=welcome` means the first socket message is `{ "t": "welcome" }` for that room. The socket closes after that message. The server keeps the seat for the resume grace, 5 seconds.

## Cleanup

```bash
.cursor/skills/verify-bip/scripts/cleanup.sh
```

That kills the dev server, the playtest server, Vite preview, cloudflared, and the Chrome pid stored under `/tmp/verify-bip`. It does not delete `/tmp/verify-bip/evidence` or `/opt/cursor/artifacts`.

Run cleanup after a failed attempt too, so the next attempt is not looking at a shared port.

## Helpers

- `.cursor/skills/verify-bip/scripts/launch.sh` starts the dev stack.
- `.cursor/skills/verify-bip/scripts/drive.mjs` is `doctor`, `two-players`, `move`, `skill`, `play`, `fps`, `combos`, `cycle`, `rifts`, `beasts`, or `proof`.
- `.cursor/skills/verify-bip/scripts/checks.sh` runs tests, typecheck, and gitleaks.
- `.cursor/skills/verify-bip/scripts/playtest.mjs` starts the tunnel. `--once` stops after the first health line.
- `.cursor/skills/verify-bip/scripts/tools.mjs` prints the path of `gitleaks` or `cloudflared`, downloading it first.
- `.cursor/skills/verify-bip/scripts/cleanup.sh` stops those processes.

The feature map is `.cursor/skills/verify-bip/features/README.md`. When the game changes, update that map with `/maintain-verification-skill`.
