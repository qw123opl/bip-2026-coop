# Terrain combos

Two roles share one room. A shatter knock into a builder wall, ember fire on rubble from a broken wall or on a pit edge, or a builder wall feeding a minion into fire or a pit raises the room combo count.

## Sub-features

- `combo-slam` stuns a minion and adds a combo when a shatter knock hits a wall.
- `combo-lava` turns rubble, or fire beside a pit, into lava and adds a combo.
- `combo-funnel` adds a combo when a wall push or a wall block sends a minion into fire or a pit.
- `combo-hud` shows `連攜 N` for that room.

## How to get to it (user POV)

- Join one room as shatter and another as builder.
- Knock a minion into a wall the builder raised.
- Break that wall, switch the second player to ember, and ignite the rubble.
- Raise a wall in front of a minion that is walking into fire.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- The room code in the command is unused on this server. The script joins `COMBO12`.

- **All three combos.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs combos`.
- **Proof.** Stdout JSON `seen` must include `slam`, `lava`, and `funnel`. `comboText` is the `#combo-label` text. Screenshots are `/tmp/verify-bip/evidence/combos/slam.png`, `lava.png`, and `funnel.png`. The phone recording is `/tmp/verify-bip/evidence/combos/combos-phone.mp4`.

## Gotchas

- The script uses `?drive=1`. That exposes `__bip`, `__bipMove`, `__bipCast`, and `__bipRole` on the page. A normal visit does not.
- Stick screen-up is world -Z. A skill aim downward is world +Z.
- Minions chase the actor closest to the boss. A player standing on a cell blocks a wall there.
- Each run needs a fresh room. `COMBO12` stays dirty after one pass.
