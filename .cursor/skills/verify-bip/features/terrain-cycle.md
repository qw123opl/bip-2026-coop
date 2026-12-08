# Terrain cycle

One player changes role in a phone-sized page. A wall breaks into rubble on the far side, that rubble becomes magma, and a hammer inside the window presses it into thick obsidian. A late break stays ordinary rubble.

## Sub-features

- `cycle-names` shows 岳坤, 裂川, and 焰璃 on the picker, the HUD, and the role tags.
- `cycle-rubble` breaks a wall into rubble after the handoff window, with no 接工.
- `cycle-magma` turns that rubble into magma.
- `cycle-obsidian` presses the magma inside the window into thick obsidian and shows 接工.

## How to get to it (user POV)

- Open the page and read the three names before joining.
- Join as 岳坤 and raise a wall.
- Wait, switch to 裂川, and break the wall.
- Switch to 焰璃 and light the rubble.
- Switch back to 岳坤 and press the magma at once.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- The room code in the command is unused on this server. The script joins `CYCLEB`.

- **The loop.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs cycle`.
- **Proof.** Stdout JSON `names.tags` is `岳坤,裂川,焰璃`. `seen` includes `lava` and `handoff`. Screenshots are `/tmp/verify-bip/evidence/cycle/picker.png`, `names.png`, `rubble.png`, `magma.png`, and `obsidian.png`. The phone recording is `/tmp/verify-bip/evidence/cycle/cycle-phone.mp4`.

## Gotchas

- The script uses `?drive=1`. That exposes `__bip`, `__bipMove`, `__bipCast`, and `__bipRole` on the page. A normal visit does not.
- The late break waits past the handoff window. Pressing the magma has to happen before that window closes.
- A player standing on a cell blocks a wall there.
