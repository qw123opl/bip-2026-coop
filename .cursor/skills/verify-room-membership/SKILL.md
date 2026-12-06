---
name: verify-room-membership
description: Model-check the bip room seat rules in server/src/server.ts. Use when a change touches handleJoin, scheduleRemove, removePlayer, or the 4 player cap, and you need every interleaving checked rather than one test.
---

# Verify room membership

A room must never hold more than 4 players, and a disconnected player keeps that seat until the reconnect timer fires. Breaking the cap lets a fifth player in. Dropping the seat at socket close makes the resume token miss the body. Tests hit a few of those orders. This check walks all of them.

The model is `RoomMembership.tla` next to this file. It names `Join`, `Disconnect`, `Resume`, and `Expire`.

- `Join` is `handleJoin` when the resume token matches nobody and `room.players.size >= MAX_PLAYERS` rejects a new player.
- `Disconnect` is the socket `close` path that calls `scheduleRemove`. The player stays in the room.
- `Resume` is `handleJoin` when `findByToken` hits and `cancelRemove` runs.
- `Expire` is that timer callback calling `removePlayer`.

`Overflow = TRUE` is the broken variant. It is the same model with the size check deleted.

Read every TLC result with the `/statechart` skill. Do not copy that skill's commands into this one. They change between releases.

## When a change touches this

The covered code is `handleJoin`, `scheduleRemove`, `cancelRemove`, and `removePlayer` in `server/src/server.ts`. A change to movement, rendering, or the stick does not need this check.

If those functions changed after the sync commit below, the model may be stale. Do not move the sync commit forward until you have read the new functions and confirmed the four actions still match them.

Sync commit: `ce3cdda7b5969fdd78ee2b370c3653bf93a97fa7`

## Run

From the repo root, with Java 21. The jar is TLC 1.8.0 at `.cursor/skills/verify-room-membership/tools/tla2tools.jar`.

```bash
node .cursor/skills/verify-room-membership/scripts/check.mjs pass
```

Exit 0 and a TLC line `Model checking completed. No error has been found.` means the cap and the pending-seat invariant hold for 4 seats and one extra player id, for every order of join, disconnect, resume, and expire.

```bash
node .cursor/skills/verify-room-membership/scripts/check.mjs broken
```

This one must exit non-zero. TLC reports `Invariant SeatCap is violated` and a state that reaches 5 members. If this command exits 0, the check can no longer catch a deleted cap. Fix the model, not the game, unless the user asked for a product change.

## How to tell a real bug from a modeling error

A real bug is a TLC behavior whose steps are legal in `server/src/server.ts` and still break `SeatCap` or `PendingSeated`.

A modeling error is a step the server cannot take. Examples: expiring a player who is not in `pending`, or joining an id that is already in `members`. Those actions are disabled in the model. If you need them, the code gained a path the model does not have. Update the model, do not weaken `SeatCap`.

`PendingSeated` says every player waiting on the reconnect timer is still in the room. If TLC says it failed on the current code (`Overflow = FALSE`), report the behavior in server words and stop. Do not set `Overflow` or drop the invariant to get a pass.

## Scope

Checked: one room, at most 4 seated players, a fifth id that must be rejected, disconnect leaving the seat pending, resume clearing pending without removing the seat, expire removing that one seat.

Not checked: token secrecy, more than one room, movement, the 5 second wall-clock length, a socket that dies without a close frame, or two sockets resuming one token at the same instant. The timer is one model step, not 5000 milliseconds.

## Maintainer

After a change that edits the covered functions and does not rerun this check, use `/maintain-formal-verification-skill`.
