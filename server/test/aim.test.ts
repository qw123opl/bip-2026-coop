import assert from "node:assert/strict";
import test from "node:test";
import {
  AIM_RANGE,
  CAST_WINDUP_TICKS,
  aimStick,
  GRID_ORIGIN,
  GRID_SIZE,
  MINION_STRIKE_DAMAGE,
  MINION_TELEGRAPH_TICKS,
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

test("an aimed ember lights the aimed cell after the windup, not the cell in front", () => {
  let state = createMatch();
  state = addActor(state, actor("e", 0.5, 0.5, "ember"));
  const aimed = indexAt(0.5, 3.5);
  const front = indexAt(1.5, 0.5);
  state = step(state, [{ id: "e", moveX: 0, moveZ: 0, cast: true, aim: { x: 0.5, z: 3.5 } }]);
  assert.equal(state.cells[aimed]?.t, "ground");
  assert.equal(hasFire(state.cells[aimed]), false);
  assert.equal(state.casts.length, 1);
  assert.ok(state.casts[0]?.cells.includes(aimed), "the scheduled cast does not hold the aimed cell");

  for (let i = 0; i < CAST_WINDUP_TICKS - 1; i += 1) state = step(state, []);
  assert.equal(hasFire(state.cells[aimed]), false, "fire landed before the windup ended");
  state = step(state, []);
  assert.equal(hasFire(state.cells[aimed]), true);
  assert.equal(hasFire(state.cells[front]), false);
});

test("an aim past AIM_RANGE lands at the range edge, not at the old front cell", () => {
  let state = createMatch();
  state = addActor(state, actor("e", 0.5, 0.5, "ember"));
  state = step(state, [{ id: "e", moveX: 0, moveZ: 0, cast: true, aim: { x: 0.5, z: 40 } }]);
  for (let i = 0; i < CAST_WINDUP_TICKS; i += 1) state = step(state, []);
  const caster = actorById(state, "e");
  const lit = fireCenters(state).map((center) => ({
    z: center.z,
    reach: Math.hypot(center.x - caster.x, center.z - caster.z),
  }));
  assert.ok(
    lit.some((cell) => cell.reach <= AIM_RANGE + Math.SQRT1_2 && cell.z > 2),
    `no fire near the range edge (${JSON.stringify(lit)})`,
  );
  for (const cell of lit) {
    assert.ok(cell.reach <= AIM_RANGE + 0.75, `fire at ${cell.reach} is past the range`);
  }
});

test("a drag to the screen edge is full aim range, including beside the skill button", () => {
  const desired = 58.5 * 1.4;
  const room = { left: 344.75, right: 45.25, up: 798.75, down: 45.25 };
  const right = aimStick(room.right, 0, room, desired);
  const down = aimStick(0, room.down, room, desired);
  assert.ok(right.x * AIM_RANGE > AIM_RANGE - 0.01, `right edge is only ${right.x * AIM_RANGE}`);
  assert.ok(down.z * AIM_RANGE > AIM_RANGE - 0.01, `bottom edge is only ${down.z * AIM_RANGE}`);
  const halfway = aimStick(0, -desired / 2, { ...room, up: 700 }, desired);
  assert.ok(Math.abs(halfway.z + 0.5) < 0.02, `open direction collapsed (${halfway.z})`);
});

test("a minion strike hits whoever stays in the circle and misses whoever left it", () => {
  let state = createMatch();
  state = addActor(state, actor("stay", 0.5, 0.5, "shatter"));
  state = addActor(state, actor("dodge", 1, 0.5, "shatter"));
  for (const minion of state.minions) {
    minion.alive = false;
    minion.respawnAt = Number.MAX_SAFE_INTEGER;
  }
  const striker = state.minions[0];
  if (!striker) throw new Error("missing minion");
  striker.alive = true;
  striker.x = 0.5;
  striker.z = 1.9;
  const still = (): TickCommand[] => [cmd("stay", 0, 0), cmd("dodge", 0, 0)];

  state = step(state, still());
  const mark = minionById(state, striker.id).telegraph;
  assert.ok(mark, "the minion did not telegraph");
  const placedAt = state.tick;
  for (const id of ["stay", "dodge"]) {
    const body = actorById(state, id);
    assert.ok(Math.hypot(body.x - mark.x, body.z - mark.z) <= mark.radius, `${id} starts outside the circle`);
  }

  let strike: FxEvent[] = [];
  while (strike.length === 0 && state.tick < placedAt + MINION_TELEGRAPH_TICKS + 5) {
    assert.ok(minionById(state, striker.id).telegraph, `telegraph gone before the strike (tick ${state.tick})`);
    const result = simulateTick(state, [cmd("stay", 0, 0), cmd("dodge", 1, 0)]);
    state = result.state;
    strike = result.fx.filter((event) => event.amount === MINION_STRIKE_DAMAGE);
  }
  assert.equal(state.tick, placedAt + MINION_TELEGRAPH_TICKS);

  const stay = actorById(state, "stay");
  const dodge = actorById(state, "dodge");
  assert.ok(Math.hypot(dodge.x - mark.x, dodge.z - mark.z) > mark.radius, "the dodger never left the circle");
  assert.ok(strike.some((event) => event.x === stay.x && event.z === stay.z), "the stayer was not hit");
  assert.equal(strike.some((event) => event.x === dodge.x && event.z === dodge.z), false, "the dodger was hit");
  assert.equal(stay.x, 0.5);
  assert.equal(stay.z, 0.5);
});

function actor(id: string, x: number, z: number, role: Actor["role"]): Actor {
  return { id, x, z, yaw: FACE_X, role, cd: emptyCooldowns(), hp: 100, maxHp: 100, pureStay: 0 };
}

function cmd(id: string, moveX: number, moveZ: number): TickCommand {
  return { id, moveX, moveZ, cast: false };
}

function step(state: SimState, commands: TickCommand[]): SimState {
  return simulateTick(state, commands).state;
}

function actorById(state: SimState, id: string): Actor {
  const found = state.actors.find((item) => item.id === id);
  if (!found) throw new Error(`missing actor ${id}`);
  return found;
}

function minionById(state: SimState, id: number): SimState["minions"][number] {
  const found = state.minions.find((item) => item.id === id);
  if (!found) throw new Error(`missing minion ${id}`);
  return found;
}

function indexAt(x: number, z: number): number {
  return Math.floor(x - GRID_ORIGIN) + Math.floor(z - GRID_ORIGIN) * GRID_SIZE;
}

function hasFire(cell: Cell | undefined): boolean {
  return !!cell && (cell.t === "ground" || cell.t === "bridge") && cell.fire !== null;
}

function fireCenters(state: SimState): Array<{ x: number; z: number }> {
  const centers: Array<{ x: number; z: number }> = [];
  state.cells.forEach((cell, index) => {
    if (!hasFire(cell)) return;
    centers.push({ x: GRID_ORIGIN + (index % GRID_SIZE) + 0.5, z: GRID_ORIGIN + Math.floor(index / GRID_SIZE) + 0.5 });
  });
  return centers;
}
