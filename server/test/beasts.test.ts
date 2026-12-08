import assert from "node:assert/strict";
import test from "node:test";
import {
  CAST_WINDUP_TICKS,
  ENEMY_CAP,
  FUNNEL_DAMAGE,
  KNOCK_TICKS,
  MUD_QUENCH,
  OOZE_CAP,
  PLAYER_MAX_HP,
  RHINO_CAP,
  SPAWN_CYCLE,
  TICK_RATE,
  addActor,
  cellCenter,
  createMatch,
  emptyCooldowns,
  simulateTick,
  type Actor,
  type EnemyKind,
  type Minion,
  type SimState,
  type TickCommand,
} from "@bip/shared";

const FACE_X = Math.atan2(1, 0);
const WINDUP = Math.round(0.8 * TICK_RATE);

test("a rhino winds up for 0.8s inside 6 cells, then charges straight for at most 8", () => {
  let state = arena();
  pose(state, "rhino", -4, 0);
  state = addActor(state, actor("p", 2, 0, FACE_X, "shatter"));
  state = step(state, []);
  let rhino = beast(state);
  assert.equal(rhino.act.t, "windup");
  if (rhino.act.t !== "windup") return;
  const dir = { dx: rhino.act.dx, dz: rhino.act.dz };
  assert.ok(dir.dx > 0.9 && Math.abs(dir.dz) < 0.1);
  const origin = { x: rhino.x, z: rhino.z };
  for (let i = 0; i < WINDUP - 1; i += 1) state = step(state, []);
  rhino = beast(state);
  assert.equal(rhino.act.t, "windup");
  assert.equal(rhino.x, origin.x);
  assert.equal(rhino.z, origin.z);
  state = step(state, []);
  rhino = beast(state);
  assert.equal(rhino.act.t, "charge");
  if (rhino.act.t !== "charge") return;
  assert.equal(rhino.act.dx, dir.dx);
  assert.equal(rhino.act.dz, dir.dz);
  const player = actorById(state, "p");
  player.x = -6;
  player.z = 6;
  for (let i = 0; i < 50 && beast(state).act.t === "charge"; i += 1) {
    state = step(state, []);
    assert.ok(Math.abs(beast(state).z - origin.z) < 0.05, "charge turned");
  }
  rhino = beast(state);
  assert.equal(rhino.act.t, "seek");
  const traveled = Math.hypot(rhino.x - origin.x, rhino.z - origin.z);
  assert.ok(Math.abs(traveled - 8) < 0.05, `traveled ${traveled}`);
  assert.equal(rhino.hp, 48 * 3);
});

test("a charging rhino turns a 3-cell wall into rubble and is stunned for 2 seconds", () => {
  let state = arena();
  pose(state, "rhino", -2, 0);
  for (const x of [0, 1, 2]) state.cells[indexAt(x + 0.5, 0.5)] = { t: "wall", readyAt: 0, by: "b" };
  state = addActor(state, actor("p", 4, 0, FACE_X, "shatter"));
  state = untilAct(state, "charge");
  state = untilAct(state, "seek");
  const rhino = beast(state);
  for (const x of [0, 1, 2]) assert.equal(state.cells[indexAt(x + 0.5, 0.5)]?.t, "rubble", `cell ${x}`);
  assert.ok(rhino.stunUntil >= state.tick + 2 * TICK_RATE - 1);
  const held = { x: rhino.x, z: rhino.z };
  state = step(state, []);
  const stayed = beast(state);
  assert.equal(stayed.x, held.x);
  assert.equal(stayed.z, held.z);
});

test("obsidian survives a charge, and the rhino is stunned for 3 seconds and hurt", () => {
  let state = arena();
  pose(state, "rhino", -2, 0);
  state.cells[indexAt(0.5, 0.5)] = { t: "obsidian", thick: false };
  state = addActor(state, actor("p", 4, 0, FACE_X, "shatter"));
  state = untilAct(state, "charge");
  const before = beast(state).hp;
  state = untilAct(state, "seek");
  const rhino = beast(state);
  assert.equal(state.cells[indexAt(0.5, 0.5)]?.t, "obsidian");
  assert.ok(rhino.stunUntil >= state.tick + 3 * TICK_RATE - 1);
  assert.equal(before - rhino.hp, 36);
});

test("a hammer strike stops a charge, knocks the rhino back about 2 cells, and stuns it for 2 seconds", () => {
  let state = arena();
  pose(state, "rhino", -3, 0);
  state = addActor(state, actor("p", 3, 0, FACE_X, "shatter"));
  state = untilAct(state, "charge");
  state = addActor(state, actor("b", beast(state).x - 1.2, beast(state).z + 1.5, FACE_X, "builder"));
  const aim = { x: beast(state).x + 1, z: beast(state).z };
  let knocked = 0;
  state = simulateTick(state, [{ id: "b", moveX: 0, moveZ: 0, cast: true, aim }]).state;
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) {
    const prev = beast(state).x;
    state = step(state, []);
    const rhino = beast(state);
    if (rhino.stunUntil > state.tick) {
      knocked = prev - rhino.x;
      break;
    }
  }
  const rhino = beast(state);
  assert.equal(rhino.act.t, "seek");
  assert.ok(rhino.stunUntil >= state.tick + 2 * TICK_RATE - 1);
  assert.ok(Math.abs(knocked - 2) < 0.35, `knocked ${knocked}`);
});

test("a charge hurts the player and knocks them back about 1.5 cells", () => {
  let state = arena();
  pose(state, "rhino", -1, 0);
  state = addActor(state, actor("p", 2, 0, FACE_X, "shatter"));
  state = untilAct(state, "charge");
  let from = 0;
  for (let i = 0; i < 40; i += 1) {
    state = step(state, []);
    const player = actorById(state, "p");
    if (player.hp < PLAYER_MAX_HP) {
      assert.equal(player.hp, PLAYER_MAX_HP - 16);
      from = player.x;
      break;
    }
  }
  assert.ok(actorById(state, "p").hp < PLAYER_MAX_HP, "player was not hit");
  for (let i = 0; i < KNOCK_TICKS; i += 1) state = step(state, []);
  const knocked = actorById(state, "p").x - from;
  assert.ok(Math.abs(knocked - 1.5) < 0.2, `knocked ${knocked}`);
});

test("a stunned rhino takes double damage from a wall push into magma", () => {
  let state = arena();
  const rhino = pose(state, "rhino", 0.5, 1.5);
  rhino.stunUntil = 10_000;
  state.cells[indexAt(0.5, 2.5)] = { t: "magma", heat: 100, bank: 0, born: state.tick, by: "e" };
  state = addActor(state, actor("b", 0.5, 0.05, 0, "builder"));
  const before = rhino.hp;
  state = resolve(state, [{ id: "b", moveX: 0, moveZ: 0, cast: true, aim: { x: 0.5, z: 1.5 } }]);
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) state = step(state, []);
  assert.equal(before - beast(state).hp, FUNNEL_DAMAGE * 2);
});

test("ooze mud lasts 8 seconds, swallows rubble, and quenches magma under 70 heat", () => {
  let state = arena();
  const ooze = pose(state, "ooze", 0, 0);
  assert.equal(ooze.hp, Math.round(48 * 0.6));
  state = addActor(state, actor("p", 6, 0, FACE_X, "shatter"));
  const trail = indexAt(0.5, 0.5);
  state = step(state, []);
  assert.equal(state.cells[trail]?.t, "mud");
  ooze.alive = false;
  ooze.respawnAt = 1e12;
  state = until(state, state.tick + 8 * TICK_RATE);
  assert.equal(state.cells[trail]?.t, "ground");

  state = arena();
  const walker = pose(state, "ooze", 0, 0);
  state.cells[indexAt(1.5, 0.5)] = { t: "rubble", born: 1, kind: "stone" };
  state.cells[indexAt(0.5, 1.5)] = { t: "magma", heat: 50, bank: 0, born: 1, by: "e" };
  state = step(state, []);
  assert.equal(state.cells[indexAt(0.5, 0.5)]?.t, "mud");
  state = step(state, []);
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "mud");
  assert.equal(state.cells[indexAt(0.5, 1.5)]?.t, "shell");
  assert.equal(walker.alive, true);
});

test("magma at heat 90 burns mud into magma", () => {
  let state = arena();
  state.cells[indexAt(0.5, 0.5)] = { t: "mud", until: state.tick + 8 * TICK_RATE };
  state.cells[indexAt(1.5, 0.5)] = { t: "magma", heat: 90, bank: 0, born: 1, by: "e" };
  state = step(state, []);
  const burned = state.cells[indexAt(0.5, 0.5)];
  assert.equal(burned?.t, "magma");
  if (burned?.t === "magma") assert.ok(burned.heat >= MUD_QUENCH);
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "magma");
});

test("a wall stops an ooze from crossing", () => {
  let state = arena();
  const ooze = pose(state, "ooze", -3, 0);
  state = addActor(state, actor("p", 4, 0, FACE_X, "shatter"));
  for (let k = 0; k < 16; k += 1) state.cells[k * 16 + 8] = { t: "wall", readyAt: 0, by: "b" };
  state = until(state, state.tick + 3 * TICK_RATE);
  assert.ok(ooze.x < 0, `crossed at ${ooze.x}`);
  assert.equal(ooze.alive, true);
});

test("an ooze leaves no mud on pure ground", () => {
  let state = createMatch();
  state.boss.alive = false;
  state.boss.respawnAt = 1e12;
  for (const minion of state.minions) {
    minion.alive = false;
    minion.respawnAt = 1e12;
  }
  for (const rift of state.rifts) rift.phase = "sealed";
  const rift = state.rifts[0];
  if (!rift) throw new Error("missing rift");
  const spot = cellCenter(rift.cells[0] ?? 0);
  pose(state, "ooze", spot.x, spot.z);
  state = step(state, []);
  assert.equal(state.cells[rift.cells[0] ?? 0]?.t, "ground");
  assert.equal(beast(state).alive, true);
});

test("rifts cycle grunt, grunt, ooze, grunt, rhino, and respect the caps", () => {
  let state = createMatch();
  state.boss.alive = false;
  state.boss.respawnAt = 1e12;
  for (const minion of state.minions) {
    minion.alive = false;
    minion.respawnAt = 1e12;
  }
  const seen: EnemyKind[] = [];
  for (let i = 0; i < 40 * TICK_RATE; i += 1) {
    const before = new Set(state.minions.map((minion) => minion.id));
    state = step(state, []);
    for (const minion of state.minions) {
      if (before.has(minion.id)) continue;
      seen.push(minion.kind);
      if (minion.kind === "grunt") {
        minion.alive = false;
        minion.respawnAt = 1e12;
      }
    }
    const rhinos = aliveKind(state, "rhino");
    const oozes = aliveKind(state, "ooze");
    const total = state.minions.filter((minion) => minion.alive).length;
    assert.ok(rhinos <= RHINO_CAP);
    assert.ok(oozes <= OOZE_CAP);
    assert.ok(total <= ENEMY_CAP);
  }
  assert.deepEqual(seen.slice(0, SPAWN_CYCLE.length), [...SPAWN_CYCLE]);
  assert.equal(aliveKind(state, "rhino"), RHINO_CAP);
  assert.equal(aliveKind(state, "ooze"), OOZE_CAP);
});

test("a waiting rhino does not revive while two rhinos are alive", () => {
  let state = arena();
  const waiting = pose(state, "rhino", -6, 0);
  waiting.alive = false;
  waiting.respawnAt = 1;
  const held = waiting.hp;
  state.minions.push(
    { ...waiting, id: 8, x: 6, z: 0, alive: true, respawnAt: 0, hp: held },
    { ...waiting, id: 9, x: 0, z: 6, alive: true, respawnAt: 0, hp: held },
  );
  state = until(state, 30);
  assert.equal(aliveKind(state, "rhino"), RHINO_CAP);
  assert.equal(state.minions.find((minion) => minion.id === waiting.id)?.alive, false);

  let open = arena();
  const solo = pose(open, "rhino", -6, 0);
  solo.alive = false;
  solo.respawnAt = 1;
  open = until(open, 5);
  assert.equal(aliveKind(open, "rhino"), 1);
});

test("a stunned or sliding ooze still takes hot magma damage", () => {
  let state = arena();
  const stunned = pose(state, "ooze", 0.5, 0.5);
  stunned.stunUntil = 10_000;
  const stunHp = stunned.hp;
  state.cells[indexAt(0.5, 0.5)] = { t: "magma", heat: 100, bank: 0, born: 1, by: "e" };
  state = step(state, []);
  const afterStun = state.minions.find((minion) => minion.id === stunned.id);
  assert.ok(afterStun);
  assert.ok(afterStun.hp < stunHp);

  let sliding = arena();
  const shoved = pose(sliding, "ooze", 0.5, 0.5);
  shoved.slide = { vx: 0, vz: 0, ticks: 8, by: "shatter", tagged: true };
  const slideHp = shoved.hp;
  sliding.cells[indexAt(0.5, 0.5)] = { t: "magma", heat: 100, bank: 0, born: 1, by: "e" };
  sliding = step(sliding, []);
  const afterSlide = sliding.minions.find((minion) => minion.id === shoved.id);
  assert.ok(afterSlide);
  assert.ok(afterSlide.hp < slideHp);
});

test("a proof room waits, then shows obsidian, a blocked ooze, cool crust, and a burn", () => {
  let state = createMatch({ proof: true });
  const proof = state.proof;
  assert.ok(proof);
  assert.equal(state.rifts.length, 0);
  assert.equal(state.boss.alive, false);
  const rhinoHp = state.minions.find((minion) => minion.id === 1)?.hp;
  state = until(state, 8 * TICK_RATE);
  assert.equal(state.minions.find((minion) => minion.id === 1)?.act.t, "windup");
  assert.equal(state.minions.find((minion) => minion.id === 2)?.x, -5.2);
  assert.equal(state.minions.find((minion) => minion.id === 3)?.x, 3.6);
  assert.equal(state.cells[indexAt(3.5, -0.5)]?.t, "obsidian");
  const cool = state.cells[proof.coolIndex];
  assert.equal(cool?.t, "magma");
  if (cool?.t === "magma") assert.equal(cool.heat, 50);
  assert.equal(state.cells[proof.mudIndex]?.t, "mud");

  state = addActor(state, actor("p", proof.rhinoWatch.x, proof.rhinoWatch.z, 0, "builder"));
  state = until(state, state.tick + 80);
  const rhino = state.minions.find((minion) => minion.id === 1);
  assert.ok(rhino);
  assert.equal(state.cells[indexAt(3.5, -0.5)]?.t, "obsidian");
  assert.equal(rhino.hp, (rhinoHp ?? 0) - 36);
  assert.ok(rhino.stunUntil > state.tick);

  state.actors[0]!.x = proof.wallWatch.x;
  state.actors[0]!.z = proof.wallWatch.z;
  let pressed = false;
  for (let i = 0; i < 90; i += 1) {
    state = step(state, []);
    const ooze = state.minions.find((minion) => minion.id === 2);
    assert.ok(ooze);
    assert.ok(ooze.x < -3.9, `ooze crossed the wall at ${ooze.x}`);
    if (ooze.x > -4.85) pressed = true;
  }
  assert.equal(pressed, true);

  state.actors[0]!.x = proof.coolWatch.x;
  state.actors[0]!.z = proof.coolWatch.z;
  state = step(state, []);
  assert.equal(state.cells[proof.coolIndex]?.t, "magma");
  let shell = false;
  for (let i = 0; i < 120; i += 1) {
    state = step(state, []);
    if (state.cells[proof.coolIndex]?.t === "shell") {
      shell = true;
      break;
    }
  }
  assert.equal(shell, true);
  const quencher = state.minions.find((minion) => minion.id === 3);
  assert.ok(quencher);
  assert.ok(quencher.x > 3.9);

  state.actors[0]!.x = proof.burnWatch.x;
  state.actors[0]!.z = proof.burnWatch.z;
  let burned = false;
  for (let i = 0; i < 50; i += 1) {
    const before = state.cells[proof.mudIndex]?.t;
    state = step(state, []);
    const mud = state.cells[proof.mudIndex];
    if (mud?.t === "magma") {
      assert.equal(before, "mud");
      assert.equal(mud.heat, 90);
      assert.equal(state.cells[proof.igniteIndex]?.t, "magma");
      burned = true;
      break;
    }
  }
  assert.equal(burned, true);
});

function arena(): SimState {
  const state = createMatch({ layout: [] });
  state.boss.alive = false;
  state.boss.respawnAt = 1e12;
  for (const minion of state.minions) {
    minion.alive = false;
    minion.respawnAt = 1e12;
  }
  return state;
}

function pose(state: SimState, kind: EnemyKind, x: number, z: number): Minion {
  const body = state.minions[0];
  if (!body) throw new Error("missing minion");
  body.kind = kind;
  body.hp = kind === "rhino" ? 48 * 3 : kind === "ooze" ? Math.round(48 * 0.6) : 48;
  body.act = { t: "seek" };
  body.x = x;
  body.z = z;
  body.alive = true;
  body.respawnAt = 0;
  body.slide = null;
  body.stunUntil = 0;
  body.telegraph = null;
  return body;
}

function beast(state: SimState): Minion {
  const found = state.minions.find((minion) => minion.alive);
  if (!found) throw new Error("missing beast");
  return found;
}

function untilAct(state: SimState, phase: Minion["act"]["t"]): SimState {
  let next = state;
  for (let i = 0; i < 90 && beast(next).act.t !== phase; i += 1) next = step(next, []);
  assert.equal(beast(next).act.t, phase);
  return next;
}

function aliveKind(state: SimState, kind: EnemyKind): number {
  return state.minions.filter((minion) => minion.alive && minion.kind === kind).length;
}

function until(state: SimState, tick: number): SimState {
  let next = state;
  while (next.tick < tick) next = step(next, []);
  return next;
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function resolve(state: SimState, commands: TickCommand[]): SimState {
  let next = simulateTick(state, commands).state;
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) next = step(next, []);
  return next;
}

function actor(id: string, x: number, z: number, yaw: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw, role, cd: emptyCooldowns(), hp: PLAYER_MAX_HP, maxHp: PLAYER_MAX_HP, pureStay: 0 };
}

function actorById(state: SimState, id: string): Actor {
  const found = state.actors.find((item) => item.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function indexAt(x: number, z: number): number {
  return Math.floor(x + 8) + Math.floor(z + 8) * 16;
}
