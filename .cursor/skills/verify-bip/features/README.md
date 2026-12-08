# bip verification map

This directory is the maintained source for verifying the browser game. Read the index before driving the app, then use the matching feature file.

## Baseline preconditions

- Launch with `.cursor/skills/verify-bip/scripts/launch.sh` so the game listens on `127.0.0.1:8787` and Vite on `127.0.0.1:5173`.
- Run `node .cursor/skills/verify-bip/scripts/drive.mjs doctor` and require `health`, `vite`, and `ownedByThisRun`.
- Never drive an instance that was not started by this verification run. Ports `5173` and `8787` cannot host a second stack.
- Each player uses its own browser context. Two tabs in one context share the resume token and will steal the seat.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Prefer `#room-label`, `#count-label`, `#combo-label`, `#banner`, `#stick`, and `.skill[data-slot]` over coordinates. The stick drag and the skill press still need a point inside those elements.
- Treat every command as literal.
- Run browser actions through `node .cursor/skills/verify-bip/scripts/drive.mjs`.
- Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting HUD, not only the final screen.
- UI proof includes `hud.json` or the command's JSON stdout, plus a screenshot under `/tmp/verify-bip/evidence/<feature>/`.
- Record the feature id and the entry point with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.mjs`, and `Gotchas`.

## Features

- [Join a room](./join-room.md) covers the first player landing in a named room.
- [Second player](./second-player.md) covers two browsers sharing one room code.
- [Move with the stick](./move-stick.md) covers dragging the on-screen stick.
- [Skill buttons](./skill-button.md) covers pressing skill 1.
- [Terrain combos](./terrain-combos.md) covers wall slam, lava, and funnel, plus the room combo count.
- [Terrain cycle](./terrain-cycle.md) covers the wall, rubble, magma, and obsidian loop, including one missed handoff and one landed handoff.
- [Rift seal](./rifts.md) covers rift spawns, mud, sealing, pure ground, and the clear screen.
- [Rhino and ooze](./beasts.md) covers the rhino charge, parry, ooze mud, and sealing the rifts with both enemies in the room.
