import assert from "node:assert/strict";
import test from "node:test";
import {
  CAST_WINDUP_TICKS,
  COMBO_LABEL,
  FIRE_DAMAGE,
  FIRE_LIFE,
  FUNNEL_DAMAGE,
  GRID_ORIGIN,
  GRID_SIZE,
  KNOCK_TICKS,
  LAVA_DAMAGE,
  LAVA_DAMAGE_PERIOD,
  MINION_HP,
  SLAM_DAMAGE,
  SLAM_STUN_TICKS,
  addActor,
  createMatch,
  emptyCooldowns,
  encodeTiles,
  removeActor,
  simulateTick,
  type Actor,
  type Cell,
  type SimState,
  type TickCommand,
} from "@bip/shared";

const FACE_X = Math.atan2(1, 0);
const FACE_Z = 0;

test("wall slam stuns and damages only when shatter knocks a minion into a builder wall", () => {
  const built = raiseWall(createMatch());
  let state = addActor(built, actor("s", 0.5, 0.5, FACE_X, "shatter"));
  placeMinion(state, 1, 1.5, 1.55);
  const before = minion(state, 1).hp;
  state = windup(state, [cmd("s", 0, 0, true)]);
  let slammed: SimState | null = null;
  for (let i = 0; i < KNOCK_TICKS + 2 && !slammed; i += 1) {
    const result = simulateTick(state, []);
    state = result.state;
    if (result.fx.some((event) => event.kind === "slam")) slammed = state;
  }
  assert.ok(slammed, "slam did not fire");
  const body = minion(slammed, 1);
  assert.equal(slammed.combos, 1);
  assert.equal(body.hp, before - SLAM_DAMAGE);
  assert.ok(body.stunUntil >= slammed.tick + SLAM_STUN_TICKS - 1);
  assert.equal(body.alive, true);
  const held = { x: body.x, z: body.z };
  for (let i = 0; i < 20; i += 1) state = step(state, []);
  const stayed = minion(state, 1);
  assert.equal(stayed.x, held.x);
  assert.equal(stayed.z, held.z);

  let alone = addActor(createMatch(), actor("s", 0.5, 0.5, FACE_X, "shatter"));
  placeMinion(alone, 1, 1.5, 1.55);
  alone = windup(alone, [cmd("s", 0, 0, true)]);
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) alone = step(alone, []);
  assert.equal(alone.combos, 0);
  assert.equal(minion(alone, 1).stunUntil, 0);
  assert.equal(minion(alone, 1).hp, MINION_HP);

  let wallOnly = raiseWall(createMatch());
  for (let i = 0; i < KNOCK_TICKS; i += 1) wallOnly = step(wallOnly, []);
  assert.equal(wallOnly.combos, 0);
});

test("lava replaces fire on shatter rubble or a pit edge and hits harder", () => {
  let state = addActor(createMatch(), actor("b", 6.5, 0.5, FACE_X, "builder"));
  state = addActor(state, actor("s", 6.5, 0.5, FACE_X, "shatter"));
  state = addActor(state, actor("e", 6.5, 0.5, FACE_X, "ember"));
  state = windup(state, [cmd("b", 0, 0, true)]);
  const cell = indexAt(7.5, 0.5);
  assert.equal(state.cells[cell]?.t, "wall");
  state = windup(state, [cmd("s", 0, 0, true)]);
  assert.equal(state.cells[cell]?.t, "rubble");
  state = windup(state, [cmd("e", 0, 0, true)]);
  const magma = state.cells[cell];
  assert.equal(magma?.t, "magma");
  assert.equal(magma.t === "magma" ? magma.heat : 0, 100);
  assert.equal(state.combos, 1);
  assert.equal(encodeTiles(state.cells, state.tick)[cell], 14);

  state = removeActor(state, "b");
  state = removeActor(state, "s");
  state = removeActor(state, "e");
  state.boss.x = 7.5;
  state.boss.z = 0.5;
  const hp = state.boss.hp;
  while (state.tick % LAVA_DAMAGE_PERIOD !== 0) state = step(state, []);
  assert.equal(state.boss.hp, hp - LAVA_DAMAGE);
  assert.equal(LAVA_DAMAGE, FIRE_DAMAGE * 2);

  let ember = addActor(createMatch(), actor("e", 0.5, 0.5, FACE_X, "ember"));
  ember = windup(ember, [cmd("e", 0, 0, true)]);
  const solo = burnAt(ember, indexAt(1.5, 0.5));
  assert.equal(solo?.kind, "fire");
  assert.equal(solo && solo.until - ember.tick, FIRE_LIFE);
  assert.equal(ember.combos, 0);

  let edge = addActor(createMatch(), actor("e", 0.5, 1.5, FACE_X, "ember"));
  edge.cells[indexAt(1.5, 0.5)] = { t: "pit", until: edge.tick + 400 };
  edge = windup(edge, [cmd("e", 0, 0, true)]);
  assert.equal(burnAt(edge, indexAt(1.5, 1.5))?.kind, "lava");
  assert.ok(edge.combos >= 1);
});

test("funnel pays a bonus only when a builder wall pushes or blocks a minion into fire or a pit", () => {
  let pushed = addActor(createMatch(), actor("e", 0.5, 3.6, Math.PI, "ember"));
  pushed = windup(pushed, [cmd("e", 0, 0, true)]);
  assert.equal(burnAt(pushed, indexAt(0.5, 2.5))?.kind, "fire");
  pushed = addActor(pushed, actor("b", 0.5, 0.05, FACE_Z, "builder"));
  placeMinion(pushed, 1, 0.5, 1.5);
  const hp = minion(pushed, 1).hp;
  pushed = windup(pushed, [cmd("b", 0, 0, true)]);
  let found = false;
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) {
    const result = simulateTick(pushed, []);
    pushed = result.state;
    if (result.fx.some((event) => event.kind === "funnel")) found = true;
  }
  assert.equal(found, true);
  assert.equal(pushed.combos, 1);
  assert.equal(minion(pushed, 1).alive, true);
  assert.equal(minion(pushed, 1).hp, hp - FUNNEL_DAMAGE);

  let plain = addActor(createMatch(), actor("b", 0.5, 0.05, FACE_Z, "builder"));
  placeMinion(plain, 1, 0.5, 1.5);
  plain = windup(plain, [cmd("b", 0, 0, true)]);
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) plain = step(plain, []);
  assert.equal(plain.combos, 0);
  assert.equal(minion(plain, 1).hp, MINION_HP);

  let blocked = addActor(createMatch(), actor("e", 0.5, 3.6, Math.PI, "ember"));
  blocked = windup(blocked, [cmd("e", 0, 0, true)]);
  assert.equal(burnAt(blocked, indexAt(0.5, 2.5))?.kind, "fire");
  blocked = addActor(blocked, actor("b", 0.5, 0.4, FACE_Z, "builder"));
  blocked = windup(blocked, [cmd("b", 0, 0, true)]);
  assert.equal(blocked.cells[indexAt(0.5, 1.5)]?.t, "wall");
  placeMinion(blocked, 1, 0.5, 2.2);
  let blockedCombo = false;
  for (let i = 0; i < 40 && !blockedCombo; i += 1) {
    const result = simulateTick(blocked, []);
    blocked = result.state;
    blockedCombo = result.fx.some((event) => event.kind === "funnel");
  }
  assert.equal(blockedCombo, true);
  assert.ok(blocked.combos >= 1);
  assert.equal(minion(blocked, 1).hp, MINION_HP - FUNNEL_DAMAGE);

  let openFire = addActor(createMatch(), actor("e", 0.5, 1.4, FACE_Z, "ember"));
  openFire = addActor(openFire, actor("p", 0.5, 4.5, FACE_Z, "shatter"));
  openFire = windup(openFire, [cmd("e", 0, 0, true)]);
  placeMinion(openFire, 1, 0.5, 2.2);
  for (let i = 0; i < 40; i += 1) openFire = step(openFire, []);
  assert.equal(openFire.combos, 0);

  assert.equal(COMBO_LABEL.slam, "牆擊");
  assert.equal(COMBO_LABEL.lava, "熔岩");
  assert.equal(COMBO_LABEL.funnel, "漏斗");
});

test("a wall push into magma still pays the funnel bonus", () => {
  let state = addActor(createMatch(), actor("b", 0.5, 0.05, FACE_Z, "builder"));
  state.cells[indexAt(0.5, 2.5)] = { t: "magma", heat: 100, bank: 0, born: state.tick, by: "e" };
  placeMinion(state, 1, 0.5, 1.5);
  const hp = minion(state, 1).hp;
  state = windup(state, [cmd("b", 0, 0, true)]);
  let found = false;
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) {
    const result = simulateTick(state, []);
    state = result.state;
    if (result.fx.some((event) => event.kind === "funnel")) found = true;
  }
  assert.equal(found, true);
  assert.equal(minion(state, 1).hp, hp - FUNNEL_DAMAGE);
});

test("a wall still pushes a stunned minion out of the new wall", () => {
  let state = addActor(createMatch(), actor("b", 0.5, 0.05, FACE_Z, "builder"));
  placeMinion(state, 1, 0.5, 1.5);
  minion(state, 1).stunUntil = 10_000;
  const start = { x: minion(state, 1).x, z: minion(state, 1).z };
  state = windup(state, [cmd("b", 0, 0, true)]);
  assert.equal(state.cells[indexAt(0.5, 1.5)]?.t, "wall");
  for (let i = 0; i < KNOCK_TICKS + 2; i += 1) state = step(state, []);
  const body = minion(state, 1);
  assert.equal(body.alive, true);
  assert.notEqual(state.cells[indexAt(body.x, body.z)]?.t, "wall");
  assert.ok(body.z > start.z + 1);
  for (let i = 0; i < 300; i += 1) state = step(state, []);
  const later = minion(state, 1);
  assert.equal(later.alive, true);
  assert.notEqual(state.cells[indexAt(later.x, later.z)]?.t, "wall");
});

function raiseWall(state: SimState): SimState {
  let next = addActor(state, actor("b", 1.5, 1.2, FACE_Z, "builder"));
  next = windup(next, [cmd("b", 0, 0, true)]);
  assert.equal(next.cells[indexAt(1.5, 2.5)]?.t, "wall");
  return next;
}

function actor(id: string, x: number, z: number, yaw: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw, role, cd: emptyCooldowns(), hp: 100, maxHp: 100, pureStay: 0 };
}

function placeMinion(state: SimState, id: number, x: number, z: number): void {
  const body = minion(state, id);
  body.x = x;
  body.z = z;
  body.alive = true;
  body.slide = null;
  body.hp = MINION_HP;
  body.stunUntil = 0;
  body.comboLock = 0;
}

function minion(state: SimState, id: number): SimState["minions"][number] {
  const body = state.minions.find((item) => item.id === id);
  if (!body) throw new Error(`missing minion ${id}`);
  return body;
}

function cmd(id: string, moveX: number, moveZ: number, cast: boolean): TickCommand {
  return { id, moveX, moveZ, cast };
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function windup(state: SimState, commands: TickCommand[]): SimState {
  let next = step(state, commands);
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) next = step(next, []);
  return next;
}

function indexAt(x: number, z: number): number {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  return i + k * GRID_SIZE;
}

function burnAt(state: SimState, index: number): Extract<Cell, { t: "ground" }>["fire"] {
  const cell = state.cells[index];
  if (!cell || (cell.t !== "ground" && cell.t !== "bridge")) return null;
  return cell.fire;
}
