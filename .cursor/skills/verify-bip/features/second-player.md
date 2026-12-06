# Second player

A second browser that opens the same room URL shares the room. Both pages show the room code and `2/4`, and both canvases show two characters.

## Sub-features

- `second-join` opens the same `?room=VERIFY` URL in a second browser context.
- `second-count` shows `2/4` on both pages.
- `second-view` shows two characters on each canvas.

## How to get to it (user POV)

- Copy the first page's address, including `?room=`.
- Open that address in a second browser profile, not a second tab of the same profile.
- Read the count at the top right of each page.

## Driving it with drive.mjs

Preconditions:

- `drive.mjs doctor` reports health, vite, and ownedByThisRun.
- The room `VERIFY` is not already full.

- **Open both players.** Run `node .cursor/skills/verify-bip/scripts/drive.mjs two-players`.
- **Proof.** The command writes `/tmp/verify-bip/evidence/second-player/hud.json`, `player-a.png`, and `player-b.png`. `hud.json` must contain `房間 VERIFY` and `2/4` for both pages. Each screenshot must show two characters.

## Gotchas

- Two tabs in one browser profile share `localStorage`. The second tab sends the first player's resume token and takes that seat, so the count stays `1/4`. The harness creates a browser context per player.
- The room button copies the URL only if the browser allows the clipboard. The proof uses the URL directly and does not click the button.
- A fifth player is outside this feature. The page would show the banner `房間已滿（最多 4 人）`. This map does not call that verified.
