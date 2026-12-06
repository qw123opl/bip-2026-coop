# Join a room

Join a room puts the first player into the room named in the page URL and shows that code on the room button.

## Sub-features

- `join-url` opens `?room=VERIFY` and waits until the room button names that room.
- `join-count` shows `1/4` for a player who is alone.

## How to get to it (user POV)

- Open `http://127.0.0.1:5173/?room=VERIFY` in a browser.
- Read the room button at the top left. It starts as `連線中…` and becomes `房間 VERIFY`.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- No other browser from this run is already in `VERIFY`.

- **Open the room.** Load the room URL in a fresh browser context. The two-player command does this for its first page before the second page arrives. Run `node .cursor/skills/verify-bip/scripts/drive.mjs two-players` only when you also want the second player. For a solo proof, run `node .cursor/skills/verify-bip/scripts/drive.mjs move`, which waits until `#count-label` is `1/4` and `#room-label` has left `連線中…`.
- **Proof.** The command writes `/tmp/verify-bip/evidence/move-stick/stick.png` and prints JSON. `#room-label` must be `房間 VERIFY` before the stick is dragged.

## Gotchas

- A context that already holds `bip-resume-token` rejoins the old body instead of creating a solo room. Use a new browser context.
- `VERIFY` must stay 2 to 8 letters or digits. Anything else is rejected as a bad room code.
- The hint text covers the middle of the screen for about 6 seconds. It does not replace the room button. Assert `#room-label`, not the hint.
