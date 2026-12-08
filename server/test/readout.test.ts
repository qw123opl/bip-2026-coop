import assert from "node:assert/strict";
import test from "node:test";
import {
  PLAYER_MAX_HP,
  RHINO_WINDUP_TICKS,
  WALL_RISE_TICKS,
  addActor,
  CAST_WINDUP_TICKS,
  GRID_ORIGIN,
  GRID_SIZE,
  castFacing,
  cellCenter,
  chargeMark,
  createMatch,
  emptyCooldowns,
  encodeGlance,
  magmaLook,
  planCast,
  simulateTick,
  TERRAIN_SHAPE,
  type Actor,
  type SimState,
  type TickCommand,
} from "@bip/shared";

test("the charge line length equals the distance a clear charge covers", () => {
  let state = arena();
  pose(state, -4, 0);
  state = addActor(state, actor("p", 1.5, 0));
  state = step(state, []);
  assert.equal(beast(state).act.t, "windup");
  const mark = chargeMark(beast(state), state.tick);
  assert.ok(mark, "windup did not publish a charge line");
  if (!mark) return;
  assert.ok(mark.fill < 0.05, `fill started at ${mark.fill}`);
  const origin = { x: beast(state).x, z: beast(state).z };
  for (let i = 0; i < RHINO_WINDUP_TICKS - 1; i += 1) state = step(state, []);
  const late = chargeMark(beast(state), state.tick);
  assert.equal(beast(state).act.t, "windup");
  assert.ok(late && late.fill > 0.9, `fill ended at ${late?.fill}`);
  const player = state.actors.find((item) => item.id === "p");
  if (!player) throw new Error("missing player");
  player.x = -6;
  player.z = 6;
  state = step(state, []);
  assert.equal(beast(state).act.t, "charge");
  for (let i = 0; i < 50 && beast(state).act.t === "charge"; i += 1) state = step(state, []);
  const done = beast(state);
  assert.equal(done.act.t, "seek");
  const traveled = Math.hypot(done.x - origin.x, done.z - origin.z);
  assert.ok(Math.abs(traveled - mark.len) < 0.05, `line ${mark.len} traveled ${traveled}`);
});

test("a rising wall and magma publish rise and heat", () => {
  const state = createMatch({ layout: [] });
  state.cells[3] = { t: "wall", readyAt: state.tick + WALL_RISE_TICKS, by: "b" };
  state.cells[4] = { t: "magma", heat: 40, bank: 0, born: 0, by: "e" };
  const born = encodeGlance(state.cells, state.tick);
  assert.equal(born.rise[3], 0);
  assert.equal(born.heat[4], 40);
  assert.equal(born.heat[3], 0);
  const ready = encodeGlance(state.cells, state.tick + WALL_RISE_TICKS);
  assert.equal(ready.rise[3], 1);
  assert.equal(ready.rise[0], 1);
});

test("an unaimed cast faces the cells ahead, not +Z", () => {
  const yaw = Math.PI;
  const plan = planCast("builder", 0.5, 0.5, yaw, null, () => false);
  const cell = cellCenter(plan.cells[0] ?? 0);
  const face = castFacing(0.5, 0.5, yaw, plan.aimX, plan.aimZ, cell.x, cell.z);
  const delta = Math.atan2(Math.sin(face - yaw), Math.cos(face - yaw));
  assert.ok(Math.abs(delta) < 0.01, `faced ${face}, yaw ${yaw}`);
});

test("shatter debris flies away from the caster who broke the wall", () => {
  let state = arena();
  const wall = indexAt(0.5, 0.5);
  state.cells[wall] = { t: "wall", readyAt: 0, by: "other" };
  const far = actor("far", 0.5, 3.5);
  far.yaw = Math.PI;
  const near = actor("near", 0.5, -1.5);
  near.yaw = 0;
  state = addActor(state, far);
  state = addActor(state, near);
  const aim = { x: 0.5, z: 0.5 };
  let chips: Array<{ dx?: number; dz?: number }> = [];
  state = step(state, [{ id: "near", moveX: 0, moveZ: 0, cast: true, aim }]);
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) {
    const result = simulateTick(state, []);
    state = result.state;
    chips = result.fx.filter((event) => event.kind === "shatter");
    if (chips.length > 0) break;
  }
  assert.ok(chips.length > 0, "the wall did not break");
  for (const chip of chips) {
    assert.equal(chip.dx, 0);
    assert.ok((chip.dz ?? 0) > 0, `debris dz ${chip.dz} points at the other shatter`);
  }
});

test("terrain shapes differ by more than color, and hot magma is taller and lighter", () => {
  const seen = new Map<string, string>();
  for (const [name, shape] of Object.entries(TERRAIN_SHAPE)) {
    const key = `${shape.height},${shape.span},${shape.lumps},${shape.lip}`;
    const prior = seen.get(key);
    assert.equal(prior, undefined, `${name} matches ${prior}`);
    seen.set(key, name);
  }
  const hot = magmaLook(100);
  const cool = magmaLook(20);
  assert.ok(hot.plume > cool.plume * 3, `plume hot ${hot.plume} cool ${cool.plume}`);
  assert.ok(luma(hot.color) > luma(cool.color) + 80);
});

function luma(hex: number): number {
  return 0.3 * ((hex >> 16) & 255) + 0.59 * ((hex >> 8) & 255) + 0.11 * (hex & 255);
}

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

function pose(state: SimState, x: number, z: number) {
  const body = state.minions[0];
  if (!body) throw new Error("missing minion");
  body.kind = "rhino";
  body.hp = 48 * 3;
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

function beast(state: SimState) {
  const found = state.minions.find((minion) => minion.alive);
  if (!found) throw new Error("missing beast");
  return found;
}

function indexAt(x: number, z: number): number {
  return Math.floor(x - GRID_ORIGIN) + Math.floor(z - GRID_ORIGIN) * GRID_SIZE;
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function actor(id: string, x: number, z: number): Actor {
  return {
    id,
    x,
    z,
    yaw: 0,
    role: "shatter",
    cd: emptyCooldowns(),
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    pureStay: 0,
  };
}
