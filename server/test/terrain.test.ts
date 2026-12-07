import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { startGameServer } from "../src/server.ts";
import {
  BOSS_ATTACK_PERIOD,
  BOSS_HP,
  BOSS_RADIUS,
  BOSS_RESPAWN,
  BOSS_SPAWN_X,
  BOSS_SPAWN_Z,
  BOSS_WINDUP,
  PLAYER_RADIUS,
  PLAYER_STRIKE_DAMAGE,
  FIRE_DAMAGE,
  GRID_ORIGIN,
  GRID_SIZE,
  MOVE_SPEED,
  SHATTER_DAMAGE,
  WALL_DAMAGE,
  addActor,
  createMatch,
  removeActor,
  simulateTick,
  type Actor,
  type Cell,
  type ServerMessage,
  type SimState,
  type TickCommand,
} from "@bip/shared";

const FACE_X = Math.atan2(1, 0);
const FACE_Z = 0;

test("open ground still moves at 6.5 units per second", () => {
  let state = createMatch();
  state = addActor(state, actor("a", 0, 0, FACE_X, "shatter"));
  for (let i = 0; i < 30; i += 1) state = step(state, [{ id: "a", moveX: 1, moveZ: 0, cast: false }]);
  const x = state.actors[0]?.x ?? 0;
  assert.ok(Math.abs(x - MOVE_SPEED) < 1e-6, `expected ${MOVE_SPEED}, got ${x}`);
});

test("shatter opens the two cells ahead and a following move stays out of the pit", () => {
  let state = createMatch();
  state = addActor(state, actor("a", 0.5, 0.5, FACE_X, "shatter"));
  state = step(state, [{ id: "a", moveX: 0, moveZ: 0, cast: true }]);
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "pit");
  assert.equal(state.cells[indexAt(2.5, 0.5)]?.t, "pit");

  for (let i = 0; i < 40; i += 1) state = step(state, [{ id: "a", moveX: 1, moveZ: 0, cast: false }]);
  const body = state.actors[0];
  assert.ok(body);
  assert.ok(body.x < 1, `center entered the pit (${body.x})`);
  assert.notEqual(state.cells[indexAt(body.x, body.z)]?.t, "pit");
});

test("shatter damages the boss standing in a cell ahead", () => {
  let state = createMatch();
  state = addActor(state, actor("a", BOSS_SPAWN_X, BOSS_SPAWN_Z - 1, FACE_Z, "shatter"));
  state = step(state, [{ id: "a", moveX: 0, moveZ: 0, cast: true }]);
  assert.equal(state.boss.hp, BOSS_HP - SHATTER_DAMAGE);
  assert.equal(state.boss.alive, true);
});

test("a second shatter on the next tick does not add pits", () => {
  let state = createMatch();
  state = addActor(state, actor("a", 0.5, 0.5, FACE_X, "shatter"));
  state = step(state, [{ id: "a", moveX: 0, moveZ: 0, cast: true }]);
  const pits = countPits(state);
  state = step(state, [{ id: "a", moveX: 0, moveZ: 1, cast: true }]);
  assert.equal(countPits(state), pits);
  assert.equal(state.cells[indexAt(0.5, 1.5)]?.t, "ground");
  assert.equal(state.cells[indexAt(0.5, 2.5)]?.t, "ground");
});

test("ember fire reaches a neighbor, skips pits, and stays within manhattan 3", () => {
  let state = createMatch();
  state = addActor(state, actor("s", 0.5, 0.5, FACE_X, "shatter"));
  state = step(state, [{ id: "s", moveX: 0, moveZ: 0, cast: true }]);
  state = addActor(state, actor("e", 0.5, 1.5, FACE_X, "ember"));
  const source = indexAt(1.5, 1.5);
  const pit = indexAt(1.5, 0.5);
  state = step(state, [{ id: "e", moveX: 0, moveZ: 0, cast: true }]);
  const ignitedAt = state.tick;
  assert.equal(fireAt(state, source)?.source, source);
  const neighbor = indexAt(2.5, 1.5);
  const diagonal = indexAt(2.5, 2.5);
  const far = indexAt(1.5 + 4, 1.5);

  while (state.tick < ignitedAt + 12) state = step(state, []);
  assert.ok(hasFire(state.cells[neighbor] ?? { t: "pit" }));
  assert.equal(hasFire(state.cells[diagonal] ?? { t: "pit" }), false);
  assert.equal(state.cells[pit]?.t, "pit");

  let guard = 0;
  while (state.cells.some((cell) => hasFire(cell))) {
    state = step(state, []);
    guard += 1;
    assert.ok(guard < 600, "fire never burned out");
    assert.equal(state.cells[pit]?.t, "pit");
    for (let n = 0; n < state.cells.length; n += 1) {
      const cell = state.cells[n];
      if (!cell || !hasFire(cell)) continue;
      assert.ok(manhattan(n, source) <= 3, `fire at ${n} is too far from ${source}`);
    }
    assert.equal(hasFire(state.cells[far] ?? { t: "pit" }), false);
  }
});

test("a builder bridge lets the stopped move cross, and ember fire spreads across it", () => {
  let state = createMatch();
  state = addActor(state, actor("s", 0.5, 0.5, FACE_X, "shatter"));
  state = addActor(state, actor("b", 0.5, 0.5, FACE_X, "builder"));
  state = addActor(state, actor("e", 0.5, 0.5, FACE_X, "ember"));
  state = step(state, [cmd("s", 0, 0, true)]);
  for (let i = 0; i < 15; i += 1) state = step(state, [cmd("s", 1, 0, false)]);
  const stopped = actorById(state, "s").x;
  assert.ok(stopped < 1, `moved into the pit (${stopped})`);

  state = step(state, [cmd("b", 0, 0, true)]);
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "bridge");
  assert.equal(state.cells[indexAt(2.5, 0.5)]?.t, "bridge");

  for (let i = 0; i < 15; i += 1) state = step(state, [cmd("s", 1, 0, false)]);
  const crossed = actorById(state, "s").x;
  assert.ok(crossed > stopped + 1, `bridge did not let the same move through (${crossed} vs ${stopped})`);
  assert.notEqual(state.cells[indexAt(actorById(state, "s").x, actorById(state, "s").z)]?.t, "pit");

  state = step(state, [cmd("e", 0, 0, true)]);
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "bridge");
  assert.ok(hasFire(state.cells[indexAt(1.5, 0.5)] ?? { t: "pit" }));
  for (let i = 0; i < 12; i += 1) state = step(state, []);
  assert.equal(state.cells[indexAt(2.5, 0.5)]?.t, "bridge");
  assert.ok(hasFire(state.cells[indexAt(2.5, 0.5)] ?? { t: "pit" }));
});

test("the first builder wall does not cover a player or trap the caster", () => {
  const spawn = { x: -1.15, z: 0.35 };
  const yaw = Math.atan2(-spawn.x, -spawn.z);
  let state = createMatch();
  state = addActor(state, actor("b", spawn.x, spawn.z, yaw, "builder"));
  state = addActor(state, actor("o", -0.5, 1.5, yaw, "shatter"));
  state = step(state, [cmd("b", 0, 0, true)]);
  assert.notEqual(state.cells[indexAt(-0.5, 1.5)]?.t, "wall");

  const start = actorById(state, "b");
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  let escaped = false;
  for (const [moveX, moveZ] of dirs) {
    let moved = state;
    for (let i = 0; i < 20; i += 1) moved = step(moved, [cmd("b", moveX, moveZ, false)]);
    const body = actorById(moved, "b");
    if (Math.hypot(body.x - start.x, body.z - start.z) > 0.5) escaped = true;
  }
  assert.equal(escaped, true);
});

test("a builder wall stops a move across that ground", () => {
  let state = createMatch();
  state = addActor(state, actor("b", 0.5, 0.05, FACE_Z, "builder"));
  state = step(state, [cmd("b", 0, 0, true)]);
  assert.equal(state.cells[indexAt(0.5, 1.5)]?.t, "wall");
  const startZ = actorById(state, "b").z;
  for (let i = 0; i < 20; i += 1) state = step(state, [cmd("b", 0, 1, false)]);
  const z = actorById(state, "b").z;
  assert.ok(z < 1, `walked through the wall (${z})`);
  assert.ok(z > startZ, "did not move toward the wall");
  assert.notEqual(state.cells[indexAt(actorById(state, "b").x, z)]?.t, "wall");
});

test("repeated shatter brings the boss to 0, then it respawns at full hp", () => {
  let state = createMatch();
  state = addActor(state, actor("a", BOSS_SPAWN_X, BOSS_SPAWN_Z - 1, FACE_Z, "shatter"));
  for (let i = 0; i < 400 && state.boss.alive; i += 1) {
    const body = actorById(state, "a");
    const cast = body.cd === 0;
    state = step(state, [frontOfBoss(state, cast)]);
  }
  assert.equal(state.boss.alive, false);
  assert.equal(state.boss.hp, 0);
  for (let i = 0; i < BOSS_RESPAWN; i += 1) state = step(state, []);
  assert.equal(state.boss.alive, true);
  assert.equal(state.boss.hp, BOSS_HP);
});

test("shatter skill shows a pit tile to the other client", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const a = await openSocket(server.port);
    const b = await openSocket(server.port);
    sockets.push(a, b);
    const seenA = collect(a);
    const seenB = collect(b);
    a.send(JSON.stringify({ t: "join", room: "TERRAIN", role: "shatter" }));
    const welcomeA = await waitFor(
      () => seenA.find((message) => message.t === "welcome"),
      2000,
      "welcome A",
    );
    if (welcomeA.t !== "welcome") throw new Error("expected welcome");
    assert.equal(welcomeA.players.find((player) => player.id === welcomeA.id)?.role, "shatter");
    b.send(JSON.stringify({ t: "join", room: "TERRAIN" }));
    await waitFor(() => seenB.find((message) => message.t === "welcome"), 2000, "welcome B");
    a.send(JSON.stringify({ t: "input", seq: 1, x: 1, z: 0 }));
    a.send(JSON.stringify({ t: "skill", slot: 1 }));
    const snap = await waitFor(() => {
      for (let i = seenB.length - 1; i >= 0; i -= 1) {
        const message = seenB[i];
        if (!message || message.t !== "snapshot") continue;
        if (message.tiles.length === 256 && message.tiles.includes(1)) return message;
      }
      return undefined;
    }, 2000, "pit tile");
    if (snap.t !== "snapshot") throw new Error("expected snapshot");
    assert.equal(snap.tiles.length, 256);
    assert.equal(snap.tiles.includes(1), true);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("a builder join keeps that role on the welcome", { timeout: 15_000 }, async () => {
  const server = await startGameServer({ host: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const ws = await openSocket(server.port);
    sockets.push(ws);
    const seen = collect(ws);
    ws.send(JSON.stringify({ t: "join", room: "TERRAIN", role: "builder" }));
    const welcome = await waitFor(() => seen.find((message) => message.t === "welcome"), 2000, "builder welcome");
    if (welcome.t !== "welcome") throw new Error("expected welcome");
    assert.equal(welcome.players.find((player) => player.id === welcome.id)?.role, "builder");
    assert.equal(welcome.tiles.length, 256);
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test("the boss stops short of the player, who can still walk away", () => {
  let state = createMatch();
  state = addActor(state, actor("a", BOSS_SPAWN_X, BOSS_SPAWN_Z + 3, FACE_Z, "shatter"));
  for (let i = 0; i < 180; i += 1) state = step(state, [cmd("a", 0, 0, false)]);
  const parked = actorById(state, "a");
  const gap = Math.hypot(parked.x - state.boss.x, parked.z - state.boss.z);
  assert.ok(gap > PLAYER_RADIUS + BOSS_RADIUS, `boss pinned the player (${gap})`);
  for (let i = 0; i < 20; i += 1) state = step(state, [cmd("a", 0, 1, false)]);
  assert.ok(actorById(state, "a").z > parked.z + 0.5, "player could not leave the boss");
});

test("the boss telegraphs before the strike hits", () => {
  let state = createMatch();
  state = addActor(state, actor("a", BOSS_SPAWN_X, BOSS_SPAWN_Z + 2, FACE_Z, "shatter"));
  let sawWindup = false;
  let hit = false;
  for (let i = 0; i < BOSS_ATTACK_PERIOD + BOSS_WINDUP + 5 && !hit; i += 1) {
    const result = simulateTick(state, [cmd("a", 0, 0, false)]);
    state = result.state;
    const mark = state.boss.telegraph;
    if (mark && !mark.struck) sawWindup = true;
    if (result.fx.some((event) => event.amount === PLAYER_STRIKE_DAMAGE)) hit = true;
  }
  assert.equal(sawWindup, true);
  assert.equal(hit, true);
});

test("ember fire and a builder wall each reduce boss hp by their constants", () => {
  let ember = createMatch();
  ember = addActor(ember, actor("e", BOSS_SPAWN_X, BOSS_SPAWN_Z - 1, FACE_Z, "ember"));
  ember = step(ember, [cmd("e", 0, 0, true)]);
  ember = removeActor(ember, "e");
  while (ember.tick % 15 !== 0) ember = step(ember, []);
  assert.equal(ember.boss.hp, BOSS_HP - FIRE_DAMAGE);

  let wall = createMatch();
  wall = addActor(wall, actor("b", BOSS_SPAWN_X, BOSS_SPAWN_Z - 1, FACE_Z, "builder"));
  wall = step(wall, [cmd("b", 0, 0, true)]);
  assert.equal(wall.boss.hp, BOSS_HP - WALL_DAMAGE);
});

function actor(id: string, x: number, z: number, yaw: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw, role, cd: 0 };
}

function cmd(id: string, moveX: number, moveZ: number, cast: boolean): TickCommand {
  return { id, moveX, moveZ, cast };
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function indexAt(x: number, z: number): number {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  return i + k * GRID_SIZE;
}

function manhattan(a: number, b: number): number {
  const ai = a % GRID_SIZE;
  const ak = Math.floor(a / GRID_SIZE);
  const bi = b % GRID_SIZE;
  const bk = Math.floor(b / GRID_SIZE);
  return Math.abs(ai - bi) + Math.abs(ak - bk);
}

function countPits(state: SimState): number {
  return state.cells.filter((cell) => cell.t === "pit").length;
}

function hasFire(cell: Cell): boolean {
  return (cell.t === "ground" || cell.t === "bridge") && cell.fire !== null;
}

function fireAt(state: SimState, index: number): { source: number } | null {
  const cell = state.cells[index];
  if (!cell || !hasFire(cell)) return null;
  return cell.t === "ground" || cell.t === "bridge" ? cell.fire : null;
}

function actorById(state: SimState, id: string): Actor {
  const found = state.actors.find((actor) => actor.id === id);
  if (!found) throw new Error(`missing actor ${id}`);
  return found;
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

async function waitFor<T>(read: () => T | undefined, timeoutMs: number, label: string): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function frontOfBoss(state: SimState, cast: boolean): TickCommand {
  const body = actorById(state, "a");
  const boss = state.boss;
  if (cast && body.z < boss.z && Math.abs(body.x - boss.x) < 0.75) {
    return cmd("a", 0, 1, true);
  }
  const dx = boss.x - body.x;
  const dz = boss.z - 1 - body.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.08) return cmd("a", 0, cast ? 1 : 0, cast);
  return cmd("a", dx / dist, dz / dist, cast);
}
