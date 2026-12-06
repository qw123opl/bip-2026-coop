# Skill buttons

Skill 1 is the left button of the three buttons at the bottom right. Pressing it marks that button on.

## Sub-features

- `skill-press` presses the button named `技能 1`.
- `skill-on` adds the `on` class while the press is active.

## How to get to it (user POV)

- Join a room.
- Press the button labeled `1` at the bottom right.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.

- **Press skill 1.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs skill`.
- **Proof.** Stdout JSON `pressed` must be true. That is the `on` class on `.skill[data-slot="1"]` while the pointer is down. The screenshot is `/tmp/verify-bip/evidence/skill-button/skill.png`.

## Gotchas

- The `on` class is removed about 320 milliseconds after the press. Read it before releasing the pointer. The command does that.
- The button does not change the character's position. A movement screenshot does not prove this feature.
- Slots 2 and 3 use the same class and `data-slot`. This feature only presses slot 1.
