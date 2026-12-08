import assert from "node:assert/strict";
import test from "node:test";
import {
  CAST_WINDUP_TICKS,
  HANDOFF_AFTER_TICKS,
  HEAT_LOSS_PER_SEC,
  MAGMA_HEAT,
  RAIN_STUN_TICKS,
  ROLE_LABEL,
  RUBBLE_CAP,
  SKILL_COOLDOWN,
  SKILL_LABEL,
  TICK_RATE,
  addActor,
  createMatch,
  emptyCooldowns,
  simulateTick,
  type Actor,
  type Cell,
  type FxEvent,
  type SimState,
  type TickCommand,
} from "@bip/shared";

const FACE_X = Math.atan2(1, 0);

test("wall, rubble, magma, then obsidian follow one another on the aimed cell", () => {
  let state = trio(0.5, 0.5);
  const cell = indexAt(1.5, 0.5);
  state = resolve(state, [cmd("b")]);
  assert.equal(state.cells[cell]?.t, "wall");
  state = resolve(state, [cmd("s")]);
  assert.equal(state.cells[cell]?.t, "rubble");
  assert.ok(rubbleOnSide(state, 1.5, 1) > rubbleOnSide(state, 1.5, -1));
  state = resolve(state, [cmd("e")]);
  assert.equal(state.cells[cell]?.t, "magma");
  state = resolve(state, [cmd("b")]);
  assert.equal(state.cells[cell]?.t, "obsidian");
});

test("a teammate standing on magma can walk away after the press", () => {
  let state = addActor(createMatch(), actor("b", 0.5, 0.5, FACE_X, "builder"));
  state = addActor(state, actor("e", 1.5, 0.5, FACE_X, "ember"));
  state.cells[indexAt(1.5, 0.5)] = { t: "magma", heat: MAGMA_HEAT, bank: 0, born: state.tick, by: "e" };
  state = resolve(state, [cmd("b", 1.5, 0.5)]);
  const startZ = actorById(state, "e").z;
  for (let i = 0; i < 20; i += 1) state = step(state, [{ id: "e", moveX: 0, moveZ: 1, cast: false }]);
  assert.ok(actorById(state, "e").z > startZ + 1);
});

test("shatter on open ground leaves every cell and drops no rubble", () => {
  let state = addActor(createMatch(), actor("s", 0.5, 0.5, FACE_X, "shatter"));
  const before = state.cells.map((cell) => cell.t);
  state = resolve(state, [cmd("s")]);
  assert.deepEqual(
    state.cells.map((cell) => cell.t),
    before,
  );
  assert.equal(count(state, "rubble"), 0);
});

test("magma that starts at 100 heat cools into shell and never becomes obsidian", () => {
  let state = trio(6.5, 0.5);
  const cell = indexAt(7.5, 0.5);
  state = resolve(state, [cmd("b")]);
  state = resolve(state, [cmd("s")]);
  assert.equal(count(state, "rubble"), 1);
  state = resolve(state, [cmd("e")]);
  assert.equal(heat(state.cells[cell]), MAGMA_HEAT);
  let previous = MAGMA_HEAT;
  let shellAt: number | null = null;
  for (let i = 0; i < TICK_RATE * 14 && shellAt === null; i += 1) {
    state = step(state, []);
    const body = state.cells[cell];
    assert.notEqual(body?.t, "obsidian");
    if (body?.t === "shell") {
      shellAt = i + 1;
      break;
    }
    const now = heat(body);
    assert.ok(now <= previous);
    assert.ok(previous - now <= 1);
    previous = now;
  }
  assert.equal(shellAt, (MAGMA_HEAT / HEAT_LOSS_PER_SEC) * TICK_RATE);
  assert.equal(state.cells[cell]?.t, "shell");
});

test("rubble is still there after 30 seconds when the cap has room", () => {
  let state = addActor(createMatch(), actor("b", 0.5, 0.5, FACE_X, "builder"));
  holdRifts(state);
  state = addActor(state, actor("s", 0.5, 0.5, FACE_X, "shatter"));
  const cell = indexAt(1.5, 0.5);
  state = resolve(state, [cmd("b")]);
  state = resolve(state, [cmd("s")]);
  assert.equal(state.cells[cell]?.t, "rubble");
  for (let i = 0; i < TICK_RATE * 30; i += 1) state = step(state, []);
  assert.equal(state.cells[cell]?.t, "rubble");
});

test("adding one rubble past the cap sinks the oldest and keeps 16", () => {
  let state = addActor(createMatch(), actor("b", 0.5, -6, FACE_X, "builder"));
  holdRifts(state);
  state = addActor(state, actor("s", 0.5, -6, FACE_X, "shatter"));
  const rows = [-6, -3, 0, 3, 6];
  for (const z of rows) {
    move(state, "b", 0.5, z);
    move(state, "s", 0.5, z);
    state = cool(state);
    state = resolve(state, [cmd("b")]);
    state = cool(state, 60);
    state = resolve(state, [cmd("s")]);
  }
  assert.equal(count(state, "rubble"), 15);
  const oldest = indexAt(1.5, -6);
  assert.equal(state.cells[oldest]?.t, "rubble");
  move(state, "b", 6.5, -6);
  move(state, "s", 6.5, -6);
  state = cool(state);
  state = resolve(state, [cmd("b")]);
  state = cool(state);
  state = resolve(state, [cmd("s")]);
  assert.equal(count(state, "rubble"), RUBBLE_CAP);
  assert.equal(state.cells[oldest]?.t, "rubble");
  move(state, "b", 6.5, -3);
  move(state, "s", 6.5, -3);
  state = cool(state);
  state = resolve(state, [cmd("b")]);
  state = cool(state);
  state = resolve(state, [cmd("s")]);
  assert.equal(count(state, "rubble"), RUBBLE_CAP);
  assert.equal(state.cells[oldest]?.t, "ground");
});

test("breaking a wall inside the handoff window makes the wider rain", () => {
  const early = swing(0.3, true);
  const late = swing(0.8, false);
  const missed = swing(1.5, false);
  assert.ok(count(early.state, "rubble") > count(missed.state, "rubble"));
  assert.equal(count(late.state, "rubble"), count(early.state, "rubble"));
  assert.ok(early.minion.stunUntil >= early.state.tick + RAIN_STUN_TICKS - 1);
  assert.ok(late.minion.stunUntil >= late.state.tick + RAIN_STUN_TICKS - 1);
  assert.equal(missed.minion.stunUntil, 0);
  assert.equal(early.handoff, true);
  assert.equal(late.handoff, true);
  assert.equal(missed.handoff, false);
  assert.equal(early.builderCd, Math.floor(early.untouchedCd / 2));
});

test("pressing magma inside the window makes thick obsidian and halves ember cooldown", () => {
  const hit = stamp(true);
  const miss = stamp(false);
  const sameWait = stamp(true, true);
  assert.equal(hit.cell?.t, "obsidian");
  assert.equal(thick(hit.cell), true);
  assert.equal(miss.cell?.t, "obsidian");
  assert.equal(thick(miss.cell), false);
  assert.equal(hit.handoff, true);
  assert.equal(miss.handoff, false);
  assert.equal(hit.emberCd, Math.floor(sameWait.emberCd / 2));
  assert.ok(hit.emberCd < sameWait.emberCd);
});

test("a minion that walks into obsidian is bounced, and thick obsidian bounces farther", () => {
  const thin = shove(false);
  const thickHit = shove(true);
  assert.ok(thin.x < thin.start);
  assert.ok(thickHit.x < thin.x);
});

test("role labels and skill labels use the three names", () => {
  assert.equal(ROLE_LABEL.builder, "岳坤");
  assert.equal(ROLE_LABEL.shatter, "裂川");
  assert.equal(ROLE_LABEL.ember, "焰璃");
  assert.equal(SKILL_LABEL.builder, "鎮山錘");
  assert.equal(SKILL_LABEL.shatter, "破壁");
  assert.equal(SKILL_LABEL.ember, "煉石");
});

function swing(offsetSec: number, withControl: boolean): {
  state: SimState;
  minion: SimState["minions"][number];
  handoff: boolean;
  builderCd: number;
  untouchedCd: number;
} {
  let state = addActor(createMatch(), actor("b", 0.5, 0.5, FACE_X, "builder"));
  state = addActor(state, actor("s", 0.5, 0.5, FACE_X, "shatter"));
  state = resolve(state, [cmd("b")]);
  const wall = state.cells[indexAt(1.5, 0.5)];
  assert.equal(wall?.t, "wall");
  const readyAt = wall.t === "wall" ? wall.readyAt : 0;
  const when = offsetSec < 0.5 ? readyAt - Math.round(offsetSec * TICK_RATE) : readyAt + Math.round(offsetSec * TICK_RATE);
  placeMinion(state, 1, 5.5, 0.5);
  const result = resolveAt(state, [cmd("s")], when);
  let untouchedCd = result.state.actors[0]?.cd.builder ?? 0;
  if (withControl) {
    let control = addActor(createMatch(), actor("b", 0.5, 0.5, FACE_X, "builder"));
    control = addActor(control, actor("s", 0.5, 0.5, FACE_X, "shatter"));
    control = resolve(control, [cmd("b")]);
    const other = control.cells[indexAt(1.5, 0.5)];
    const otherReady = other?.t === "wall" ? other.readyAt : readyAt;
    const controlWhen = otherReady + (when - readyAt);
    control = resolveAt(control, [cmd("s", 0.5, 3.5)], controlWhen).state;
    untouchedCd = actorById(control, "b").cd.builder;
  }
  return {
    state: result.state,
    minion: minion(result.state, 1),
    handoff: result.fx.some((event) => event.kind === "handoff"),
    builderCd: actorById(result.state, "b").cd.builder,
    untouchedCd,
  };
}

function stamp(inside: boolean, missAim = false): { cell: Cell | undefined; emberCd: number; handoff: boolean } {
  let state = trio(6.5, 0.5);
  state = resolve(state, [cmd("b")]);
  state = resolve(state, [cmd("s")]);
  state = resolve(state, [cmd("e")]);
  const cell = indexAt(7.5, 0.5);
  assert.equal(state.cells[cell]?.t, "magma");
  const when = inside ? state.tick + Math.round(0.4 * TICK_RATE) : state.tick + HANDOFF_AFTER_TICKS + Math.round(0.5 * TICK_RATE);
  const aim = missAim ? cmd("b", 6.5, 3.5) : cmd("b");
  const result = resolveAt(state, [aim], when);
  return {
    cell: result.state.cells[cell],
    emberCd: actorById(result.state, "e").cd.ember,
    handoff: result.fx.some((event) => event.kind === "handoff"),
  };
}

function shove(thickWall: boolean): { x: number; start: number } {
  let state = trio(0.5, 0.5);
  state = resolve(state, [cmd("b")]);
  state = resolve(state, [cmd("s")]);
  state = resolve(state, [cmd("e")]);
  if (thickWall) state = resolve(state, [cmd("b")]);
  else state = resolveAt(state, [cmd("b")], state.tick + HANDOFF_AFTER_TICKS + 20).state;
  assert.equal(state.cells[indexAt(1.5, 0.5)]?.t, "obsidian");
  state = remove(state, "b");
  state = remove(state, "s");
  state = remove(state, "e");
  state = addActor(state, actor("prey", 4.5, 0.5, FACE_X, "builder"));
  state.boss.x = 6;
  state.boss.z = 0.5;
  for (const body of state.minions) body.alive = false;
  placeMinion(state, 1, 0.85, 0.5);
  const start = minion(state, 1).x;
  state = step(state, []);
  return { x: minion(state, 1).x, start };
}

function trio(x: number, z: number): SimState {
  let state = addActor(createMatch(), actor("b", x, z, FACE_X, "builder"));
  state = addActor(state, actor("s", x, z, FACE_X, "shatter"));
  state = addActor(state, actor("e", x, z, FACE_X, "ember"));
  return state;
}

function holdRifts(state: SimState): void {
  for (const rift of state.rifts) rift.nextSpawnAt = 1_000_000;
}

function cool(state: SimState, ticks = SKILL_COOLDOWN): SimState {
  let next = state;
  for (let i = 0; i < ticks; i += 1) next = step(next, []);
  return next;
}

function resolve(state: SimState, commands: TickCommand[]): SimState {
  return resolveAt(state, commands, state.tick + 1 + CAST_WINDUP_TICKS).state;
}

function resolveAt(state: SimState, commands: TickCommand[], when: number): { state: SimState; fx: FxEvent[] } {
  let next = state;
  const fx: FxEvent[] = [];
  while (next.tick < when - CAST_WINDUP_TICKS - 1) next = step(next, []);
  let cast = simulateTick(next, commands);
  next = cast.state;
  fx.push(...cast.fx);
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) {
    cast = simulateTick(next, []);
    next = cast.state;
    fx.push(...cast.fx);
  }
  assert.equal(next.tick, when);
  return { state: next, fx };
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function cmd(id: string, x = 0, z = 0): TickCommand {
  return { id, moveX: 0, moveZ: 0, cast: true, aim: x === 0 && z === 0 ? null : { x, z } };
}

function actor(id: string, x: number, z: number, yaw: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw, role, cd: emptyCooldowns(), hp: 100, maxHp: 100, pureStay: 0 };
}

function move(state: SimState, id: string, x: number, z: number): void {
  const body = actorById(state, id);
  body.x = x;
  body.z = z;
  body.yaw = FACE_X;
}

function remove(state: SimState, id: string): SimState {
  const next = simulateTick(state, []).state;
  next.actors = next.actors.filter((item) => item.id !== id);
  return next;
}

function placeMinion(state: SimState, id: number, x: number, z: number): void {
  const body = minion(state, id);
  body.x = x;
  body.z = z;
  body.alive = true;
  body.slide = null;
  body.hp = 48;
  body.stunUntil = 0;
  body.telegraph = null;
}

function minion(state: SimState, id: number): SimState["minions"][number] {
  const body = state.minions.find((item) => item.id === id);
  if (!body) throw new Error(`missing minion ${id}`);
  return body;
}

function actorById(state: SimState, id: string): Actor {
  const body = state.actors.find((item) => item.id === id);
  if (!body) throw new Error(`missing actor ${id}`);
  return body;
}

function indexAt(x: number, z: number): number {
  return Math.floor(x + 8) + Math.floor(z + 8) * 16;
}

function count(state: SimState, kind: Cell["t"]): number {
  return state.cells.filter((cell) => cell.t === kind).length;
}

function heat(cell: Cell | undefined): number {
  return cell?.t === "magma" ? cell.heat : -1;
}

function thick(cell: Cell | undefined): boolean {
  return cell?.t === "obsidian" && cell.thick;
}

function rubbleOnSide(state: SimState, x: number, sign: number): number {
  let total = 0;
  for (let i = 0; i < state.cells.length; i += 1) {
    if (state.cells[i]?.t !== "rubble") continue;
    const spot = -8 + (i % 16) + 0.5;
    if (sign > 0 ? spot > x : spot < x) total += 1;
  }
  return total;
}
