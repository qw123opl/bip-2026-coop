import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { MOVE_SPEED, TICK_DT, type PlayerState, type ServerMessage } from "@bip/shared";
import { RESUME_GRACE_MS, startGameServer, type RunningServer } from "../src/server.ts";

test("two clients see each other's position updates", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    const a = await openSocket(server.port);
    const b = await openSocket(server.port);
    sockets.push(a, b);
    const seenByA = collect(a);
    const seenByB = collect(b);

    a.send(JSON.stringify({ t: "join", room: "TEST" }));
    const welcomeA = await waitFor(
      () => seenByA.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "welcome A",
    );

    b.send(JSON.stringify({ t: "join", room: "TEST" }));
    const welcomeB = await waitFor(
      () => seenByB.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "welcome B",
    );
    assert.equal(welcomeB.room, "TEST");
    assert.notEqual(welcomeA.id, welcomeB.id);

    const aAtStart = playerById(welcomeB.players, welcomeA.id);
    const bAtStart = playerById(welcomeB.players, welcomeB.id);
    assert.ok(aAtStart, "B's welcome includes A");
    assert.ok(bAtStart, "B's welcome includes B");

    const started = Date.now();
    let seqA = 1;
    timers.push(
      setInterval(() => {
        a.send(JSON.stringify({ t: "input", seq: seqA, x: 1, z: 0 }));
        seqA += 1;
      }, 30),
    );

    const aMoved = await waitFor(() => {
      return latestBeyond(seenByB, welcomeA.id, "x", aAtStart.x, 1.2);
    }, 2000, "B sees A move");
    const elapsed = (Date.now() - started) / 1000;
    const maxDelta = MOVE_SPEED * (elapsed + 0.25) + MOVE_SPEED * TICK_DT * 4;
    assert.ok(aMoved.x - aAtStart.x >= 1.2, "A moved at least 1.2 units on B's view");
    assert.ok(
      aMoved.x - aAtStart.x < maxDelta,
      `A's move was simulated, not teleported (${aMoved.x - aAtStart.x} vs max ${maxDelta})`,
    );

    clearTimers(timers);
    let stopSeq = seqA;
    for (let i = 0; i < 3; i += 1) {
      a.send(JSON.stringify({ t: "input", seq: stopSeq, x: 0, z: 0 }));
      stopSeq += 1;
    }

    const bBefore = await waitFor(() => latestPlayer(seenByA, welcomeB.id), 2000, "A sees B");
    assert.ok(Math.abs(bBefore.z - bAtStart.z) < 0.2, "B stays put until B sends input");

    const bStartZ = bBefore.z;
    let seqB = 1;
    timers.push(
      setInterval(() => {
        b.send(JSON.stringify({ t: "input", seq: seqB, x: 0, z: 1 }));
        seqB += 1;
      }, 30),
    );

    const bMoved = await waitFor(() => {
      return latestBeyond(seenByA, welcomeB.id, "z", bStartZ, 1.2);
    }, 2000, "A sees B move");
    assert.ok(bMoved.z - bStartZ >= 1.2, "B moved at least 1.2 units on A's view");
  } finally {
    clearTimers(timers);
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("a fifth player is rejected and a solo player can join", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const solo = await join(server, sockets, undefined);
    assert.equal(solo.t, "welcome");
    assert.match(solo.room, /^[A-Z0-9]{4}$/);
    assert.equal(solo.players.length, 1);

    const room = "FULL01";
    for (let i = 0; i < 4; i += 1) {
      const welcome = await join(server, sockets, room);
      assert.equal(welcome.t, "welcome");
      assert.equal(welcome.players.length, i + 1);
    }
    const fifth = await openSocket(server.port);
    sockets.push(fifth);
    const seen = collect(fifth);
    fifth.send(JSON.stringify({ t: "join", room }));
    const rejected = await waitFor(
      () => seen.find((message): message is Extract<ServerMessage, { t: "reject" }> => message.t === "reject"),
      2000,
      "reject",
    );
    assert.equal(rejected.reason, "full");
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("a public player id cannot take over a connection", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const room = "RESUME1";
    const owner = await openSocket(server.port);
    sockets.push(owner);
    const seenOwner = collect(owner);
    owner.send(JSON.stringify({ t: "join", room }));
    const welcome = await waitFor(
      () => seenOwner.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "owner welcome",
    );
    assert.match(welcome.token, /^[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(welcome.players).includes(welcome.token), false);

    const watcher = await openSocket(server.port);
    sockets.push(watcher);
    const seenWatcher = collect(watcher);
    watcher.send(JSON.stringify({ t: "join", room }));
    await waitFor(
      () => seenWatcher.find((message) => message.t === "welcome"),
      2000,
      "watcher welcome",
    );

    for (let i = 0; i < 2; i += 1) {
      const extra = await join(server, sockets, room);
      assert.equal(extra.players.length, i + 3);
    }

    const thief = await openSocket(server.port);
    sockets.push(thief);
    const seenThief = collect(thief);
    thief.send(JSON.stringify({ t: "join", room, resume: welcome.id }));
    const rejected = await waitFor(
      () => seenThief.find((message): message is Extract<ServerMessage, { t: "reject" }> => message.t === "reject"),
      2000,
      "thief rejected",
    );
    assert.equal(rejected.reason, "full");
    assert.equal(JSON.stringify(seenWatcher).includes(welcome.token), false);

    const resumed = await openSocket(server.port);
    sockets.push(resumed);
    const seenResumed = collect(resumed);
    resumed.send(JSON.stringify({ t: "join", room, resume: welcome.token }));
    const again = await waitFor(
      () => seenResumed.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "resume welcome",
    );
    assert.equal(again.id, welcome.id);
    assert.equal(again.players.length, 4);
    assert.equal(JSON.stringify(again.players).includes(again.token), false);
    const stillThere = await waitFor(() => latestPlayer(seenWatcher, welcome.id), 2000, "owner still listed");
    assert.equal(stillThere.id, welcome.id);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("flooded input stays within 6.5 units in one second", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    const ws = await openSocket(server.port);
    sockets.push(ws);
    const seen = collectStamped(ws);
    ws.send(JSON.stringify({ t: "join", room: "SPEED2" }));
    const welcome = await waitFor(() => {
      const entry = seen.find((item) => item.message.t === "welcome");
      return entry?.message.t === "welcome" ? entry.message : undefined;
    }, 2000, "flood welcome");
    const self = playerById(welcome.players, welcome.id);
    assert.ok(self, "welcome includes self");

    let seq = 1;
    let sent = 0;
    const floodStarted = Date.now();
    const sendMove = () => {
      ws.send(JSON.stringify({ t: "input", seq, x: 1, z: 0 }));
      seq += 1;
      sent += 1;
    };
    timers.push(setInterval(sendMove, 8));

    await new Promise((resolve) => setTimeout(resolve, 1600));
    clearTimers(timers);

    const samples = seen.flatMap((entry) => {
      if (entry.at < floodStarted) return [];
      if (entry.message.t !== "snapshot" && entry.message.t !== "welcome") return [];
      const player = playerById(entry.message.players, welcome.id);
      if (!player) return [];
      return [{ at: entry.at, tick: entry.message.tick, x: player.x }];
    });
    const origin = samples[0];
    assert.ok(origin, "snapshot after the flood started");
    const end = samples.find((sample) => sample.at >= origin.at + 1000);
    assert.ok(end, "snapshot at least one second later");
    const elapsed = (end.at - origin.at) / 1000;
    const delta = end.x - origin.x;
    const perSecond = delta / elapsed;
    const ceiling = MOVE_SPEED + MOVE_SPEED * TICK_DT * 3;
    assert.ok(elapsed >= 1 && elapsed < 1.2, `window ${elapsed}s is not about one second`);
    assert.ok(sent > 60, `client sent ${sent} inputs, need more than 60`);
    assert.ok(delta > MOVE_SPEED * 0.3, `expected real travel, got ${delta}`);
    assert.ok(
      delta <= ceiling,
      `moved ${delta} in ${elapsed}s (${perSecond.toFixed(3)} u/s, ticks ${origin.tick}->${end.tick}), ceiling ${ceiling}`,
    );
  } finally {
    clearTimers(timers);
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("a dropped player resumes the same body", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const room = "DROP1";
    const ws = await openSocket(server.port);
    sockets.push(ws);
    const seen = collect(ws);
    ws.send(JSON.stringify({ t: "join", room }));
    const welcome = await waitFor(
      () => seen.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "drop welcome",
    );
    for (let seq = 1; seq <= 20; seq += 1) {
      ws.send(JSON.stringify({ t: "input", seq, x: 1, z: 0 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const moved = await waitFor(() => latestPlayer(seen, welcome.id), 2000, "moved before drop");
    assert.ok(moved.x > welcome.players[0]?.x, "player left the spawn before dropping");
    const parkedX = moved.x;
    ws.close();
    await new Promise((resolve) => setTimeout(resolve, 500));

    const again = await openSocket(server.port);
    sockets.push(again);
    const seenAgain = collect(again);
    again.send(JSON.stringify({ t: "join", room, resume: welcome.token }));
    const resumed = await waitFor(
      () => seenAgain.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "resume after drop",
    );
    const body = playerById(resumed.players, welcome.id);
    assert.equal(resumed.id, welcome.id);
    assert.ok(body, "resumed welcome includes the same id");
    assert.ok(Math.abs(body.x - parkedX) < 0.4, `position held (${body.x} vs ${parkedX})`);
    assert.equal(resumed.players.length, 1);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("a dropped seat stays taken until the grace ends", { timeout: 20_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const room = "HOLD1";
    const owners = [];
    for (let i = 0; i < 4; i += 1) owners.push(await join(server, sockets, room));
    const owner = owners[0];
    assert.ok(owner);
    sockets[0]?.close();
    await new Promise((resolve) => setTimeout(resolve, 300));

    const stranger = await openSocket(server.port);
    sockets.push(stranger);
    const seenStranger = collect(stranger);
    stranger.send(JSON.stringify({ t: "join", room }));
    const rejected = await waitFor(
      () => seenStranger.find((message): message is Extract<ServerMessage, { t: "reject" }> => message.t === "reject"),
      2000,
      "seat held",
    );
    assert.equal(rejected.reason, "full");

    const again = await openSocket(server.port);
    sockets.push(again);
    const seenAgain = collect(again);
    again.send(JSON.stringify({ t: "join", room, resume: owner.token }));
    const resumed = await waitFor(
      () => seenAgain.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "owner reclaims full room",
    );
    assert.equal(resumed.id, owner.id);
    assert.equal(resumed.players.length, 4);

    for (const socket of sockets) socket.close();
    await new Promise((resolve) => setTimeout(resolve, RESUME_GRACE_MS + 400));
    const fresh = await openSocket(server.port);
    sockets.push(fresh);
    const seenFresh = collect(fresh);
    fresh.send(JSON.stringify({ t: "join", room }));
    const created = await waitFor(
      () => seenFresh.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "room after grace",
    );
    assert.equal(created.players.length, 1);
    assert.equal(created.players.some((player) => player.id === owner.id), false);
    assert.ok(created.tick < 5, `empty room kept ticking (${created.tick})`);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("burst input cannot outrun the server tick", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    const ws = await openSocket(server.port);
    sockets.push(ws);
    const seen = collect(ws);
    ws.send(JSON.stringify({ t: "join", room: "SPEED1" }));
    const welcome = await waitFor(
      () => seen.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
      2000,
      "speed welcome",
    );
    const startX = playerById(welcome.players, welcome.id)?.x;
    assert.equal(typeof startX, "number");
    const started = Date.now();
    let seq = 1;
    for (let i = 0; i < 30; i += 1) {
      ws.send(JSON.stringify({ t: "input", seq, x: 1, z: 0 }));
      seq += 1;
    }
    timers.push(
      setInterval(() => {
        ws.send(JSON.stringify({ t: "input", seq, x: 1, z: 0 }));
        seq += 1;
      }, 16),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    clearTimers(timers);
    const latest = await waitFor(() => latestPlayer(seen, welcome.id), 2000, "speed position");
    const elapsed = (Date.now() - started) / 1000;
    const delta = latest.x - (startX ?? 0);
    const ceiling = MOVE_SPEED * (elapsed + TICK_DT * 2);
    assert.ok(delta < ceiling, `moved ${delta} in ${elapsed}s, ceiling ${ceiling}`);
    assert.ok(delta > MOVE_SPEED * 0.15, `expected movement, got ${delta}`);
  } finally {
    clearTimers(timers);
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

async function join(
  server: RunningServer,
  sockets: WebSocket[],
  room: string | undefined,
): Promise<Extract<ServerMessage, { t: "welcome" }>> {
  const ws = await openSocket(server.port);
  sockets.push(ws);
  const seen = collect(ws);
  ws.send(JSON.stringify(room ? { t: "join", room } : { t: "join" }));
  const welcome = await waitFor(
    () => seen.find((message): message is Extract<ServerMessage, { t: "welcome" }> => message.t === "welcome"),
    2000,
    "welcome",
  );
  return welcome;
}

function openSocket(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function collect(ws: WebSocket): ServerMessage[] {
  const messages: ServerMessage[] = [];
  ws.on("message", (data) => {
    messages.push(JSON.parse(data.toString()) as ServerMessage);
  });
  return messages;
}

function collectStamped(ws: WebSocket): Array<{ at: number; message: ServerMessage }> {
  const messages: Array<{ at: number; message: ServerMessage }> = [];
  ws.on("message", (data) => {
    messages.push({ at: Date.now(), message: JSON.parse(data.toString()) as ServerMessage });
  });
  return messages;
}

function playerById(players: PlayerState[], id: string): PlayerState | undefined {
  return players.find((player) => player.id === id);
}

function latestPlayer(messages: ServerMessage[], id: string): PlayerState | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || (message.t !== "snapshot" && message.t !== "welcome")) continue;
    const player = playerById(message.players, id);
    if (player) return player;
  }
  return undefined;
}

function latestBeyond(
  messages: ServerMessage[],
  id: string,
  axis: "x" | "z",
  start: number,
  delta: number,
): PlayerState | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || (message.t !== "snapshot" && message.t !== "welcome")) continue;
    const player = playerById(message.players, id);
    if (player && player[axis] - start >= delta) return player;
  }
  return undefined;
}

async function waitFor<T>(read: () => T | undefined, timeoutMs: number, label: string): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function clearTimers(timers: ReturnType<typeof setInterval>[]): void {
  for (const timer of timers.splice(0)) clearInterval(timer);
}
