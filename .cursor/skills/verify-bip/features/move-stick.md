# Move with the stick

The stick at the bottom left moves the local character. Dragging it moves the knob away from the center.

## Sub-features

- `stick-drag` presses the stick and moves the pointer to the right.
- `stick-knob` leaves `#stick-knob` translated away from `0px, 0px`.

## How to get to it (user POV)

- Join a room so the HUD shows a count.
- Press the control named `移動搖桿` and drag.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.

- **Drag the stick.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs move`.
- **Proof.** Stdout JSON `knob` must be a `translate(...)` other than `translate(0px, 0px)`. The screenshot is `/tmp/verify-bip/evidence/move-stick/stick.png`.

## Gotchas

- Leaving the page while the stick is held does not clear it. `blur` clears keyboard keys only. Do not switch browser targets between the press and the knob assertion.
- A drag that stays inside the dead zone leaves the knob near the center and the character still. The command moves 70 pixels from the stick center, which is outside that zone on a 390 pixel wide viewport.
- The character's world position is not a DOM field. The knob transform is the observable result this command asserts. A screenshot that only shows the arena, with the knob still centered, is a failure.
