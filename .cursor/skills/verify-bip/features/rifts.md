# Rift seal

A room starts with two small rifts and one large rift. Open rifts spawn enemies and spit mud. Obsidian seals them. The clear screen shows when every rift is sealed.

## Sub-features

- Rift counter. The `#rift-label` reads `裂口 已封/總數`.
- Spawn. An open rift puts an enemy on or beside itself.
- Mud warning. The ground around an open rift pulses, then walls, rubble, magma, and shell in that patch become ground. Obsidian stays.
- Small seal. Ordinary obsidian on or beside a small rift seals it and leaves a green ring.
- Large seal. Ordinary obsidian shakes the camera and shows `不夠硬`. Joined obsidian seals the large rift.
- Clear. The last seal turns the remaining enemies to ash, then the `#victory` panel shows the time. `#restart` opens a new fight.

## How to get to it (user POV)

- Open the page with `role=builder`.
- Walk to a dark purple crack. Wait for an enemy to appear there, then for the ground to pulse and a nearby wall to fall.
- Build a wall, break it, melt the rubble, and press the magma after the handoff window. A small rift seals. Pressing inside the window makes the thicker obsidian a large rift needs.
- Seal the remaining rift. The panel says `過關` and a time. `再來一場` starts again.

## Driving it with drive.mjs

- Launch with `BIP_RIFT_FAST=1` so spawns take 2 seconds and mud takes 16 seconds. A room started without that variable keeps 6 seconds and 20 seconds. The page cannot turn the flag on.
- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- **The slice.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs rifts`.

## Gotchas

- The fast clock is read from the server environment when the room is created. Restarting the page does not change it.
- One browser context switches 岳坤, 裂川, and 焰璃. The camera follows that player, so the cracks stay in frame.
- Mud deletes an in-progress wall. The driver retries the craft until the obsidian tile sticks.
