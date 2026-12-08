import assert from "node:assert/strict";
import test from "node:test";
import {
  ASH_TICKS,
  CAST_WINDUP_TICKS,
  DEFAULT_RIFT_CLOCK,
  ENEMY_CAP,
  FAST_RIFT_CLOCK,
  MINION_RESPAWN_TICKS,
  HANDOFF_AFTER_TICKS,
  PLAYER_MAX_HP,
  PLAYER_SPAWNS,
  PURE_RADIUS,
  TICK_RATE,
  addActor,
  cellCenter,
  cellDistance,
  createMatch,
  emptyCooldowns,
  pureCells,
  restartMatch,
  riftClockFromEnv,
  simulateTick,
  touchesRift,
  type Actor,
  type Cell,
  type FxEvent,
  type Rift,
  type RiftSpec,
  type SimState,
  type TickCommand,
} from "@bip/shared";

const FACE_X = Math.atan2(1, 0);

test("a new room opens two small rifts and one large rift, each at least 5 cells from every spawn", () => {
  const state = createMatch();
  const small = state.rifts.filter((rift) => rift.size === "small");
  const large = state.rifts.filter((rift) => rift.size === "large");
  assert.equal(small.length, 2);
  assert.equal(large.length, 1);
  assert.equal(large[0]?.cells.length, 4);
  for (const rift of small) assert.equal(rift.cells.length, 1);
  const anchors = state.rifts.map((rift) => rift.cells[0] ?? -1);
  for (let left = 0; left < anchors.length; left += 1) {
    for (let right = left + 1; right < anchors.length; right += 1) {
      assert.ok(cellDistance(anchors[left] ?? 0, anchors[right] ?? 0) >= 6);
    }
  }
  for (const rift of state.rifts) {
    for (const cell of rift.cells) {
      const spot = cellCenter(cell);
      for (const spawn of PLAYER_SPAWNS) {
        const dist = Math.hypot(spot.x - spawn.x, spot.z - spawn.z);
        assert.ok(dist >= 5, `rift ${rift.id} is ${dist.toFixed(2)} from a spawn`);
      }
    }
  }
});

test("each open rift spawns one enemy after 6 seconds, and spawning stops at 12", () => {
  let state = createMatch();
  const started = alive(state);
  state = until(state, 6 * TICK_RATE);
  assert.equal(alive(state), started + state.rifts.length);
  for (const rift of state.rifts) {
    const born = state.minions.filter((minion) => minion.alive && minion.id > started && nearRift(minion.x, minion.z, rift));
    assert.equal(born.length, 1, `rift ${rift.id} spawned ${born.length}`);
  }
  state = until(state, 24 * TICK_RATE);
  assert.equal(alive(state), ENEMY_CAP);
  const capped = alive(state);
  state = until(state, state.tick + 6 * TICK_RATE);
  assert.equal(alive(state), capped);
});

test("a dead enemy still holds a slot, so a rift cannot push the field past 12", () => {
  let state = createMatch();
  state = until(state, 24 * TICK_RATE);
  assert.equal(state.minions.length, ENEMY_CAP);
  const victim = state.minions.find((minion) => minion.alive);
  if (!victim) throw new Error("missing enemy");
  const nextSpawn = Math.min(...state.rifts.map((rift) => rift.nextSpawnAt));
  victim.alive = false;
  victim.respawnAt = nextSpawn + MINION_RESPAWN_TICKS;
  const ids = state.minions.map((minion) => minion.id);
  state = until(state, victim.respawnAt);
  assert.equal(state.minions.length, ENEMY_CAP);
  assert.equal(alive(state), ENEMY_CAP);
  assert.deepEqual(
    state.minions.map((minion) => minion.id),
    ids,
  );
});

test("mud flattens wall, rubble, magma, and shell inside 1.5 cells, leaves obsidian, and warns for 1 second", () => {
  let state = createMatch();
  const rift = state.rifts.find((item) => item.size === "small" && (item.cells[0] ?? 0) % 16 >= 8);
  if (!rift) throw new Error("missing east rift");
  const origin = rift.cells[0] ?? 0;
  const inside = shift(origin, -1, 0);
  const rubble = shift(origin, 0, -1);
  const magma = shift(origin, -1, -1);
  const shell = shift(origin, 1, 0);
  const obsidian = shift(origin, 1, -1);
  const outside = shift(origin, -3, 0);
  state = until(state, DEFAULT_RIFT_CLOCK.mudTicks - DEFAULT_RIFT_CLOCK.warnTicks - 1);
  assert.equal(riftById(state, rift.id).phase, "open");
  state.cells[inside] = { t: "wall", readyAt: 0, by: "b" };
  state.cells[rubble] = { t: "rubble", born: 1, kind: "stone" };
  state.cells[magma] = { t: "magma", heat: 40, bank: 0, born: state.tick, by: "e" };
  state.cells[shell] = { t: "shell" };
  state.cells[obsidian] = { t: "obsidian", thick: false };
  state.cells[outside] = { t: "wall", readyAt: 0, by: "b" };
  state = step(state, []);
  assert.equal(riftById(state, rift.id).phase, "warning");
  assert.equal(state.cells[inside]?.t, "wall");
  state = until(state, DEFAULT_RIFT_CLOCK.mudTicks);
  assert.equal(state.cells[inside]?.t, "ground");
  assert.equal(state.cells[rubble]?.t, "ground");
  assert.equal(state.cells[magma]?.t, "ground");
  assert.equal(state.cells[shell]?.t, "ground");
  assert.equal(state.cells[obsidian]?.t, "obsidian");
  assert.equal(state.cells[outside]?.t, "wall");
  assert.equal(riftById(state, rift.id).phase, "open");
});

test("ordinary obsidian beside a small rift seals it, and it stops spawning and spitting", () => {
  let state = createMatch();
  const rift = smallRift(state);
  const spot = beside(rift);
  const pressed = press(state, spot.x, spot.z, false);
  state = pressed.state;
  assert.equal(state.cells[spot.index]?.t, "obsidian");
  assert.equal((state.cells[spot.index] as Cell).t === "obsidian" && !(state.cells[spot.index] as { thick: boolean }).thick, true);
  assert.equal(riftById(state, rift.id).phase, "sealed");
  const ids = new Set(state.minions.map((minion) => minion.id));
  const shell = shift(rift.cells[0] ?? 0, 0, -1);
  state.cells[shell] = { t: "shell" };
  state.actors = [];
  state.boss.alive = false;
  state = until(state, state.tick + 20 * TICK_RATE);
  const newcomers = state.minions.filter((minion) => !ids.has(minion.id));
  assert.equal(
    newcomers.some((minion) => nearRift(minion.x, minion.z, riftById(state, rift.id))),
    false,
  );
  assert.equal(state.cells[shell]?.t, "shell");
  assert.equal(riftById(state, rift.id).phase, "sealed");
});

test("a large rift ignores ordinary obsidian and seals when joined obsidian appears", () => {
  let state = createMatch();
  const rift = state.rifts.find((item) => item.size === "large");
  if (!rift) throw new Error("missing large rift");
  const spot = beside(rift);
  const thin = press(state, spot.x, spot.z, false);
  state = thin.state;
  assert.equal(riftById(state, rift.id).phase, "open");
  assert.equal(
    thin.fx.some((event) => event.kind === "soft"),
    true,
  );
  const thick = press(state, spot.x, spot.z, true);
  state = thick.state;
  assert.equal(state.cells[spot.index]?.t, "obsidian");
  assert.equal((state.cells[spot.index] as { t: string; thick?: boolean }).thick, true);
  assert.equal(riftById(state, rift.id).phase, "sealed");
});

test("sealed ground heals 10 percent in 5 seconds and refuses enemy spawns", () => {
  let state = createMatch();
  const rift = smallRift(state);
  const home = cellCenter(rift.cells[0] ?? 0);
  state = press(state, beside(rift).x, beside(rift).z, false).state;
  const healed = pureCells(state);
  assert.ok(healed.includes(rift.cells[0] ?? -1));
  const far = shift(rift.cells[0] ?? 0, 4, 0);
  assert.equal(healed.includes(far), false);
  for (const cell of healed) {
    const dist = Math.min(...rift.cells.map((origin) => cellDistance(cell, origin)));
    assert.ok(dist <= PURE_RADIUS + 1e-6);
  }
  state.boss.alive = false;
  for (const minion of state.minions) {
    minion.alive = false;
    minion.respawnAt = Number.MAX_SAFE_INTEGER;
  }
  state = addActor(state, actor("healer", home.x, home.z, FACE_X, "builder"));
  const body = actorById(state, "healer");
  body.hp = PLAYER_MAX_HP / 2;
  state = until(state, state.tick + 5 * TICK_RATE);
  const after = actorById(state, "healer").hp;
  const gain = (after - PLAYER_MAX_HP / 2) / PLAYER_MAX_HP;
  assert.ok(Math.abs(gain - 0.1) <= 0.01, `gained ${(gain * 100).toFixed(2)}%`);

  const blocked = blockedSpawn();
  assert.equal(blocked.spawned, false);
  assert.equal(blocked.alive, blocked.before);
});

test("sealing the last rift records the time and removes the remaining enemies after the ash", () => {
  let state = createMatch();
  for (const rift of [...state.rifts]) {
    const spot = beside(rift);
    state = press(state, spot.x, spot.z, rift.size === "large").state;
  }
  assert.ok(state.victory);
  assert.ok((state.victory?.seconds ?? 0) > 0);
  assert.equal(state.victory?.seconds, Math.round((state.victory?.tick ?? 0) / TICK_RATE * 10) / 10);
  assert.ok(state.minions.some((minion) => minion.alive));
  const sealedAt = state.tick;
  state = until(state, sealedAt + ASH_TICKS);
  assert.equal(state.minions.length, 0);
  const restarted = restartMatch(state);
  assert.equal(restarted.victory, null);
  assert.equal(restarted.tick, 0);
  assert.ok(restarted.rifts.every((rift) => rift.phase === "open"));
  assert.equal(restarted.actors.length, state.actors.length);
});

test("short rift clocks come from the dev flag or a test option, not from a default room", () => {
  const room = createMatch();
  assert.equal(room.clock.spawnTicks, 6 * TICK_RATE);
  assert.equal(room.clock.mudTicks, 20 * TICK_RATE);
  assert.equal(room.rifts[0]?.nextSpawnAt, DEFAULT_RIFT_CLOCK.spawnTicks);
  assert.equal(riftClockFromEnv({}), null);
  assert.equal(riftClockFromEnv({ BIP_RIFT_FAST: "true" }), null);
  assert.equal(riftClockFromEnv({ BIP_RIFT_FAST: "1" })?.spawnTicks, FAST_RIFT_CLOCK.spawnTicks);
  const fast = createMatch({ clock: FAST_RIFT_CLOCK });
  assert.equal(fast.rifts[0]?.nextSpawnAt, FAST_RIFT_CLOCK.spawnTicks);
  assert.equal(fast.clock.mudTicks, 16 * TICK_RATE);
});

function blockedSpawn(): { spawned: boolean; before: number; alive: number } {
  const layout: RiftSpec[] = [
    { size: "small", i: 8, k: 8 },
    { size: "small", i: 6, k: 6 },
    { size: "small", i: 6, k: 8 },
    { size: "small", i: 6, k: 10 },
    { size: "small", i: 8, k: 6 },
    { size: "small", i: 8, k: 10 },
    { size: "small", i: 10, k: 6 },
    { size: "small", i: 10, k: 8 },
    { size: "small", i: 10, k: 10 },
  ];
  let state = createMatch({
    layout,
    clock: { spawnTicks: 400, mudTicks: 2000, warnTicks: TICK_RATE },
  });
  const open = state.rifts[0];
  if (!open) throw new Error("missing open rift");
  for (const rift of state.rifts.slice(1)) {
    const anchor = rift.cells[0] ?? 0;
    const i = anchor % 16;
    const k = Math.floor(anchor / 16);
    const awayI = i >= 8 ? i + 1 : i - 1;
    const awayK = k >= 8 ? k + 1 : k - 1;
    const spot = cellCenter(awayI + awayK * 16);
    state = press(state, spot.x, spot.z, false).state;
  }
  assert.equal(riftById(state, open.id).phase, "open");
  assert.ok(state.rifts.slice(1).every((rift) => riftById(state, rift.id).phase === "sealed"));
  const before = alive(state);
  state = until(state, state.clock.spawnTicks + HANDOFF_AFTER_TICKS);
  const born = state.minions.filter((minion) => minion.id > 4 && nearRift(minion.x, minion.z, riftById(state, open.id)));
  return { spawned: born.length > 0, before, alive: alive(state) };
}

function smallRift(state: SimState): Rift {
  const rift = state.rifts.find((item) => item.size === "small");
  if (!rift) throw new Error("missing small rift");
  return rift;
}

function riftById(state: SimState, id: number): Rift {
  const rift = state.rifts.find((item) => item.id === id);
  if (!rift) throw new Error(`missing rift ${id}`);
  return rift;
}

function beside(rift: Rift): { x: number; z: number; index: number } {
  const origin = rift.cells[0] ?? 0;
  const i = origin % 16;
  const k = Math.floor(origin / 16);
  const ni = i >= 8 ? i - 1 : i + 1;
  const index = ni + k * 16;
  const spot = cellCenter(index);
  return { x: spot.x, z: spot.z, index };
}

function shift(origin: number, di: number, dk: number): number {
  const i = (origin % 16) + di;
  const k = Math.floor(origin / 16) + dk;
  return i + k * 16;
}

function nearRift(x: number, z: number, rift: Rift): boolean {
  const index = Math.floor(x + 8) + Math.floor(z + 8) * 16;
  return touchesRift(rift.cells, index);
}

function press(state: SimState, x: number, z: number, thick: boolean): { state: SimState; fx: FxEvent[] } {
  let next = state;
  const standX = x - 1.2;
  const mason = next.actors.find((actor) => actor.id === "mason");
  if (!mason) next = addActor(next, actor("mason", standX, z, FACE_X, "builder"));
  else {
    mason.x = standX;
    mason.z = z;
    mason.yaw = FACE_X;
    mason.role = "builder";
    mason.cd.builder = 0;
  }
  const index = Math.floor(x + 8) + Math.floor(z + 8) * 16;
  next.cells[index] = {
    t: "magma",
    heat: 80,
    bank: 0,
    born: thick ? next.tick : next.tick - HANDOFF_AFTER_TICKS - 40,
    by: "mason",
  };
  return resolve(next, [{ id: "mason", moveX: 0, moveZ: 0, cast: true, aim: { x, z } }]);
}

function alive(state: SimState): number {
  return state.minions.filter((minion) => minion.alive).length;
}

function until(state: SimState, tick: number): SimState {
  let next = state;
  while (next.tick < tick) next = step(next, []);
  return next;
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function resolve(state: SimState, commands: TickCommand[]): { state: SimState; fx: FxEvent[] } {
  let next = state;
  const fx: FxEvent[] = [];
  let cast = simulateTick(next, commands);
  next = cast.state;
  fx.push(...cast.fx);
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) {
    cast = simulateTick(next, []);
    next = cast.state;
    fx.push(...cast.fx);
  }
  return { state: next, fx };
}

function actorById(state: SimState, id: string): Actor {
  const found = state.actors.find((actor) => actor.id === id);
  if (!found) throw new Error(`missing actor ${id}`);
  return found;
}

function actor(id: string, x: number, z: number, yaw: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw, role, cd: emptyCooldowns(), hp: PLAYER_MAX_HP, maxHp: PLAYER_MAX_HP, pureStay: 0 };
}
