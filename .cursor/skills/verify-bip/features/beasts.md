# Rhino and ooze

A rift cycles grunts, oozes, and rhinos. A rhino winds up, then charges in a straight line and can break a wall into rubble. An ooze leaves mud that swallows rubble and dies to hot magma. A wall still stops the ooze. Sealing every rift still clears the room.

## Sub-features

- Windup. Inside 6 cells the rhino lowers its head and paints an orange line, then charges without turning.
- Wall break. The charge turns the wall it hits into rubble. Ember can melt that rubble.
- Parry. A hammer swing during the charge stops it and stuns the rhino.
- Mud. The ooze paints brown-green mud, and that mud replaces rubble it touches.
- Burn. Magma at 70 heat or more replaces neighboring mud.
- Block. A wall between the ooze and its goal keeps the ooze on its own side.
- Clear. Joined or ordinary obsidian still seals the rifts and shows the clear panel.

## How to get to it (user POV)

- Open the page with `role=builder`.
- Walk up to the horned rhino. Wait for the head to drop and the line to appear, then step aside.
- Put a wall on the charge line. After it breaks, switch to 焰璃 and melt the rubble.
- Swing the hammer while the next charge is coming.
- Find the green blob. Stand where it walks so the ground turns brown-green, then burn that patch.
- Raise a wall in front of the blob.
- Seal the three rifts the same way as a rift clear.

## Driving it with drive.mjs

- Launch with `BIP_RIFT_FAST=1` so a rhino and an ooze appear within a few seconds. A room started without that variable keeps the 6 second spawn.
- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- **The slice.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs beasts`.

## Gotchas

- The fast clock is read when the room is created. Restarting the page does not change it.
- The charge line is locked when the windup starts. Stepping aside after that does not turn the rhino.
- One browser context switches 岳坤, 裂川, and 焰璃. The camera follows that player.
