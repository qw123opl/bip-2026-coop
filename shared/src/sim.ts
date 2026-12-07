import type { AimPoint } from "./combat";
import { GRID_ORIGIN, GRID_SIZE, cellCenter, cellIndexAt, inGrid } from "./grid";
import { PLAYER_RADIUS, TICK_DT, stepMovement } from "./move";

export const FIRE_LIFE = 75;
export const FIRE_SPREAD_AGE = 12;
export const FIRE_SPREAD_RANGE = 3;
export const FIRE_DAMAGE = 8;
export const FIRE_DAMAGE_PERIOD = 15;
export const SHATTER_DAMAGE = 34;
export const WALL_DAMAGE = 28;
export const SKILL_COOLDOWN = 24;
export const BOSS_HP = 80;
export const BOSS_SPEED = 1.6;
export const BOSS_RADIUS = 0.9;
export const BOSS_ATTACK_PERIOD = 90;
export const BOSS_WINDUP = 20;
export const BOSS_STRIKE_RADIUS = 1.7;
export const BOSS_RESPAWN = 90;
export const BOSS_FLASH_TICKS = 6;
export const BOSS_AGGRO_RANGE = 7;
export const BOSS_STRIKE_LINGER = 8;
export const PLAYER_STRIKE_DAMAGE = 12;
export const BOSS_SPAWN_X = 0.5;
export const BOSS_SPAWN_Z = -5.5;
export const PIT_RECOVER_TICKS = 210;
export const PIT_WARN_TICKS = 45;
export const BOSS_PIT_DAMAGE = 50;
export const MINION_COUNT = 4;
export const MINION_SPEED = 1.15;
export const MINION_RADIUS = 0.28;
export const MINION_RESPAWN_TICKS = 120;
export const SHATTER_KNOCK_DISTANCE = 2.2;
export const SHATTER_KNOCK_RADIUS = 1.25;
export const WALL_PUSH_DISTANCE = 1.6;
export const KNOCK_TICKS = 10;

export type Role = "shatter" | "ember" | "builder";

export type Fire = { until: number; ignited: number; source: number };

export type Cell =
  | { t: "ground"; fire: Fire | null }
  | { t: "pit"; until: number }
  | { t: "wall" }
  | { t: "bridge"; fire: Fire | null; until: number };

export type Cooldowns = Record<Role, number>;

export type Actor = { id: string; x: number; z: number; yaw: number; role: Role; cd: Cooldowns };

export type MinionSlide = { vx: number; vz: number; ticks: number };

/** A strike circle locked at windup start and tested against positions at strikeAt. */
export type Telegraph = { x: number; z: number; radius: number; strikeAt: number; struck: boolean };

export type Minion = {
  id: number;
  x: number;
  z: number;
  yaw: number;
  alive: boolean;
  respawnAt: number;
  slide: MinionSlide | null;
  nextAttackAt: number;
  telegraph: Telegraph | null;
  flashUntil: number;
};

export type Boss = {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnAt: number;
  flashUntil: number;
  nextAttackAt: number;
  telegraph: Telegraph | null;
};

/** Cells are fixed when the cast is scheduled. Caster movement during the windup does not retarget. */
export type ScheduledCast = {
  actorId: string;
  role: Role;
  aimX: number;
  aimZ: number;
  cells: number[];
  resolveAt: number;
};

export type SimState = {
  tick: number;
  cells: Cell[];
  actors: Actor[];
  minions: Minion[];
  boss: Boss;
  casts: ScheduledCast[];
};

export type TickCommand = { id: string; moveX: number; moveZ: number; cast: boolean; aim?: AimPoint | null };

export type FxEvent = { x: number; z: number; amount: number; heavy: boolean; cell: number | null };

export type TickResult = { state: SimState; fx: FxEvent[]; shake: boolean };

export type TileCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

const MINION_SPAWNS: ReadonlyArray<{ x: number; z: number }> = [
  { x: 0.5, z: 7.5 },
  { x: 0.5, z: -7.5 },
  { x: 7.5, z: 0.5 },
  { x: -7.5, z: 0.5 },
];

export function emptyCooldowns(): Cooldowns {
  return { shatter: 0, ember: 0, builder: 0 };
}

const NEIGHBORS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function createMatch(): SimState {
  const cells: Cell[] = [];
  for (let n = 0; n < GRID_SIZE * GRID_SIZE; n += 1) {
    cells.push({ t: "ground", fire: null });
  }
  return {
    tick: 0,
    cells,
    actors: [],
    minions: MINION_SPAWNS.slice(0, MINION_COUNT).map((spot, index) => ({
      id: index + 1,
      x: spot.x,
      z: spot.z,
      yaw: 0,
      alive: true,
      respawnAt: 0,
      slide: null,
      nextAttackAt: 0,
      telegraph: null,
      flashUntil: 0,
    })),
    boss: {
      x: BOSS_SPAWN_X,
      z: BOSS_SPAWN_Z,
      yaw: 0,
      hp: BOSS_HP,
      maxHp: BOSS_HP,
      alive: true,
      respawnAt: 0,
      flashUntil: 0,
      nextAttackAt: BOSS_ATTACK_PERIOD,
      telegraph: null,
    },
    casts: [],
  };
}

export function addActor(state: SimState, actor: Actor): SimState {
  const next = cloneState(state);
  next.actors.push({ ...actor });
  return next;
}

export function removeActor(state: SimState, id: string): SimState {
  const next = cloneState(state);
  next.actors = next.actors.filter((actor) => actor.id !== id);
  return next;
}

export function setActorRole(state: SimState, id: string, role: Role): SimState {
  const next = cloneState(state);
  const actor = next.actors.find((item) => item.id === id);
  if (actor) actor.role = role;
  return next;
}

export function simulateTick(state: SimState, commands: TickCommand[]): TickResult {
  const next = cloneState(state);
  const fx: FxEvent[] = [];
  let shake = false;
  next.tick += 1;
  const tick = next.tick;
  recoverCells(next);
  clearExpiredFire(next.cells, tick);
  spreadFire(next.cells, tick);

  const byId = new Map<string, TickCommand>();
  for (const command of commands) byId.set(command.id, command);

  for (const actor of next.actors) {
    const command = byId.get(actor.id);
    const moved = stepMovement(
      actor.x,
      actor.z,
      actor.yaw,
      command?.moveX ?? 0,
      command?.moveZ ?? 0,
      TICK_DT,
      playerProbe(next),
    );
    actor.x = moved.x;
    actor.z = moved.z;
    actor.yaw = moved.yaw;
    for (const role of ["shatter", "ember", "builder"] as const) {
      if (actor.cd[role] > 0) actor.cd[role] -= 1;
    }
    if (!command?.cast || actor.cd[actor.role] !== 0) continue;
    actor.cd[actor.role] = SKILL_COOLDOWN;
    const cast = applyCast(next, actor, fx);
    if (cast.shake) shake = true;
  }

  if (bossOnFire(next) && tick % FIRE_DAMAGE_PERIOD === 0) {
    if (hurtBoss(next.boss, FIRE_DAMAGE, tick)) {
      fx.push({ x: next.boss.x, z: next.boss.z, amount: FIRE_DAMAGE, heavy: false, cell: null });
    }
  }

  stepMinions(next);
  if (resolveBossPit(next, fx)) shake = true;

  const bossFx = stepBoss(next);
  fx.push(...bossFx.fx);
  if (bossFx.shake) shake = true;

  return { state: next, fx, shake };
}

export function encodeTiles(cells: Cell[], tick = 0): TileCode[] {
  const tiles: TileCode[] = [];
  for (const cell of cells) {
    if (cell.t === "pit") tiles.push(cellWarns(cell.until, tick) ? 6 : 1);
    else if (cell.t === "wall") tiles.push(2);
    else if (cell.t === "bridge") {
      const warn = cellWarns(cell.until, tick);
      if (cell.fire && warn) tiles.push(8);
      else if (cell.fire) tiles.push(5);
      else if (warn) tiles.push(7);
      else tiles.push(3);
    } else tiles.push(cell.fire ? 4 : 0);
  }
  return tiles;
}

function cellWarns(until: number, tick: number): boolean {
  return until - tick <= PIT_WARN_TICKS && until - tick > 0;
}

export function blockedAt(
  tiles: readonly TileCode[],
  x: number,
  z: number,
  radius: number,
  boss: { x: number; z: number; alive: boolean } | null,
): boolean {
  return destinationBlocked(
    x,
    z,
    radius,
    (i, k) => {
      const tile = tiles[i + k * GRID_SIZE];
      return tile === 1 || tile === 6;
    },
    (i, k) => tiles[i + k * GRID_SIZE] === 2,
    boss,
  );
}

function cloneState(state: SimState): SimState {
  return structuredClone(state);
}

function clearExpiredFire(cells: Cell[], tick: number): void {
  for (const cell of cells) {
    if ((cell.t === "ground" || cell.t === "bridge") && cell.fire && tick >= cell.fire.until) {
      cell.fire = null;
    }
  }
}

function spreadFire(cells: Cell[], tick: number): void {
  const seeds: Array<{ index: number; source: number }> = [];
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    if (!cell || (cell.t !== "ground" && cell.t !== "bridge") || !cell.fire) continue;
    if (tick - cell.fire.ignited !== FIRE_SPREAD_AGE) continue;
    seeds.push({ index, source: cell.fire.source });
  }
  for (const seed of seeds) {
    const i = seed.index % GRID_SIZE;
    const k = Math.floor(seed.index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      const ni = i + di;
      const nk = k + dk;
      if (!inGrid(ni, nk)) continue;
      const index = ni + nk * GRID_SIZE;
      if (manhattan(index, seed.source) > FIRE_SPREAD_RANGE) continue;
      ignite(cells, index, tick, seed.source);
    }
  }
}

function ignite(cells: Cell[], index: number, tick: number, source: number): boolean {
  const cell = cells[index];
  if (!cell || (cell.t !== "ground" && cell.t !== "bridge") || cell.fire) return false;
  cell.fire = { until: tick + FIRE_LIFE, ignited: tick, source };
  return true;
}

function applyCast(state: SimState, actor: Actor, fx: FxEvent[]): { shake: boolean } {
  if (actor.role === "shatter") return castShatter(state, actor, fx);
  if (actor.role === "ember") return castEmber(state, actor, fx);
  return castBuilder(state, actor, fx);
}

function castShatter(state: SimState, actor: Actor, fx: FxEvent[]): { shake: boolean } {
  const targets = cellsAhead(actor, [1, 2]);
  const until = state.tick + PIT_RECOVER_TICKS;
  const opened: number[] = [];
  for (const index of targets) {
    if (!toPit(state.cells, index, until)) continue;
    opened.push(index);
    const center = cellCenter(index);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index });
  }
  buryMinions(state);
  knockMinions(state, actor, opened);
  let overlaps = false;
  for (const index of targets) {
    if (bossHitsCell(state.boss, index)) overlaps = true;
  }
  if (!overlaps || !hurtBoss(state.boss, SHATTER_DAMAGE, state.tick)) return { shake: false };
  fx.push({
    x: state.boss.x,
    z: state.boss.z,
    amount: SHATTER_DAMAGE,
    heavy: true,
    cell: null,
  });
  return { shake: true };
}

function castEmber(state: SimState, actor: Actor, fx: FxEvent[]): { shake: boolean } {
  const index = cellsAhead(actor, [1])[0];
  if (index === undefined) return { shake: false };
  if (!ignite(state.cells, index, state.tick, index)) return { shake: false };
  const center = cellCenter(index);
  fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index });
  return { shake: false };
}

function castBuilder(state: SimState, actor: Actor, fx: FxEvent[]): { shake: boolean } {
  const ahead = cellsAhead(actor, [1])[0];
  if (ahead === undefined) return { shake: false };
  const cell = state.cells[ahead];
  if (!cell) return { shake: false };
  if (cell.t === "pit") {
    const { di, dk } = cardinal(actor.yaw);
    let i = ahead % GRID_SIZE;
    let k = Math.floor(ahead / GRID_SIZE);
    for (let step = 0; step < 3; step += 1) {
      if (!inGrid(i, k)) break;
      const index = i + k * GRID_SIZE;
      const pit = state.cells[index];
      if (pit?.t !== "pit") break;
      state.cells[index] = { t: "bridge", fire: null, until: pit.until };
      const center = cellCenter(index);
      fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index });
      i += di;
      k += dk;
    }
    return { shake: false };
  }
  if (cell.t !== "ground") return { shake: false };
  const { di, dk } = cardinal(actor.yaw);
  const pi = -dk;
  const pk = di;
  const ci = ahead % GRID_SIZE;
  const ck = Math.floor(ahead / GRID_SIZE);
  const raised: number[] = [];
  for (const step of [-1, 0, 1]) {
    const i = ci + pi * step;
    const k = ck + pk * step;
    if (!inGrid(i, k)) continue;
    const index = i + k * GRID_SIZE;
    if (state.cells[index]?.t !== "ground") continue;
    if (playerCoversCell(state, index)) continue;
    state.cells[index] = { t: "wall" };
    raised.push(index);
    const center = cellCenter(index);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index });
  }
  pushMinionsFromWalls(state, actor, raised);
  let damaged = false;
  for (const index of raised) {
    if (damaged || !bossHitsCell(state.boss, index)) continue;
    if (!hurtBoss(state.boss, WALL_DAMAGE, state.tick)) continue;
    damaged = true;
    fx.push({ x: state.boss.x, z: state.boss.z, amount: WALL_DAMAGE, heavy: true, cell: null });
  }
  return { shake: damaged };
}

function toPit(cells: Cell[], index: number, until: number): boolean {
  const cell = cells[index];
  if (!cell || (cell.t !== "ground" && cell.t !== "bridge" && cell.t !== "wall")) return false;
  cells[index] = { t: "pit", until };
  return true;
}

function recoverCells(state: SimState): void {
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (!cell) continue;
    if ((cell.t === "pit" || cell.t === "bridge") && state.tick >= cell.until) {
      state.cells[index] = { t: "ground", fire: null };
    }
  }
}

function knockMinions(state: SimState, actor: Actor, opened: number[]): void {
  for (const minion of state.minions) {
    if (!minion.alive) continue;
    let near = false;
    for (const index of opened) {
      const center = cellCenter(index);
      if (Math.hypot(minion.x - center.x, minion.z - center.z) <= SHATTER_KNOCK_RADIUS) near = true;
    }
    if (!near) continue;
    const dx = minion.x - actor.x;
    const dz = minion.z - actor.z;
    const dist = Math.hypot(dx, dz);
    const dir =
      dist > 0.001
        ? { x: dx / dist, z: dz / dist }
        : { x: Math.sin(actor.yaw), z: Math.cos(actor.yaw) };
    const length = Math.hypot(dir.x, dir.z) || 1;
    minion.slide = {
      vx: ((dir.x / length) * SHATTER_KNOCK_DISTANCE) / KNOCK_TICKS,
      vz: ((dir.z / length) * SHATTER_KNOCK_DISTANCE) / KNOCK_TICKS,
      ticks: KNOCK_TICKS,
    };
    minion.yaw = Math.atan2(dir.x, dir.z);
  }
}

function pushMinionsFromWalls(state: SimState, actor: Actor, raised: number[]): void {
  const { di, dk } = cardinal(actor.yaw);
  for (const minion of state.minions) {
    if (!minion.alive) continue;
    let covered = false;
    for (const index of raised) {
      const i = index % GRID_SIZE;
      const k = Math.floor(index / GRID_SIZE);
      if (circleHitsCell(minion.x, minion.z, MINION_RADIUS, i, k)) covered = true;
    }
    if (!covered) continue;
    minion.slide = {
      vx: (di * WALL_PUSH_DISTANCE) / KNOCK_TICKS,
      vz: (dk * WALL_PUSH_DISTANCE) / KNOCK_TICKS,
      ticks: KNOCK_TICKS,
    };
    minion.yaw = Math.atan2(di, dk);
  }
}

function stepMinions(state: SimState): void {
  const target = nearestActor(state);
  for (const minion of state.minions) {
    if (!minion.alive) {
      if (state.tick >= minion.respawnAt) reviveMinion(state, minion);
      continue;
    }
    const slideLeft = minion.slide;
    if (slideLeft && slideLeft.ticks > 0) {
      const moved = slide(minion.x, minion.z, slideLeft.vx, slideLeft.vz, outsideGrid);
      minion.x = moved.x;
      minion.z = moved.z;
      slideLeft.ticks -= 1;
      if (slideLeft.ticks <= 0) {
        minion.slide = null;
        if (centerIsWall(state, minion.x, minion.z)) {
          const spot = nearestFloor(state, minion.x, minion.z);
          if (spot) {
            minion.x = spot.x;
            minion.z = spot.z;
          }
        }
      }
    } else if (target) {
      const dx = target.x - minion.x;
      const dz = target.z - minion.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const step = Math.min(MINION_SPEED * TICK_DT, dist);
        const scale = step / dist;
        minion.yaw = Math.atan2(dx, dz);
        const moved = slide(minion.x, minion.z, dx * scale, dz * scale, minionProbe(state));
        minion.x = moved.x;
        minion.z = moved.z;
      }
    }
    if (centerIsPit(state, minion.x, minion.z)) killMinion(state, minion);
  }
}

function reviveMinion(state: SimState, minion: Minion): void {
  const spot = edgeSpawn(state, minion.id);
  minion.x = spot.x;
  minion.z = spot.z;
  minion.yaw = 0;
  minion.alive = true;
  minion.respawnAt = 0;
  minion.slide = null;
}

function edgeSpawn(state: SimState, selfId: number): { x: number; z: number } {
  let best = MINION_SPAWNS[0] ?? { x: 0.5, z: 7.5 };
  let bestScore = -1;
  for (const spot of MINION_SPAWNS) {
    const occupied = state.minions.some(
      (other) => other.id !== selfId && other.alive && Math.hypot(other.x - spot.x, other.z - spot.z) < 0.8,
    );
    if (occupied) continue;
    let nearest = 99;
    for (const actor of state.actors) nearest = Math.min(nearest, Math.hypot(actor.x - spot.x, actor.z - spot.z));
    if (state.boss.alive) nearest = Math.min(nearest, Math.hypot(state.boss.x - spot.x, state.boss.z - spot.z));
    if (nearest > bestScore) {
      bestScore = nearest;
      best = spot;
    }
  }
  return best;
}

function killMinion(state: SimState, minion: Minion): void {
  minion.alive = false;
  minion.slide = null;
  minion.respawnAt = state.tick + MINION_RESPAWN_TICKS;
}

function buryMinions(state: SimState): void {
  for (const minion of state.minions) {
    if (minion.alive && centerIsPit(state, minion.x, minion.z)) killMinion(state, minion);
  }
}

function resolveBossPit(state: SimState, fx: FxEvent[]): boolean {
  const boss = state.boss;
  if (!boss.alive || !centerIsPit(state, boss.x, boss.z)) return false;
  if (!hurtBoss(boss, BOSS_PIT_DAMAGE, state.tick)) return false;
  fx.push({ x: boss.x, z: boss.z, amount: BOSS_PIT_DAMAGE, heavy: true, cell: null });
  if (!boss.alive) return true;
  const spot = nearestFloor(state, boss.x, boss.z);
  if (!spot) return true;
  boss.x = spot.x;
  boss.z = spot.z;
  return true;
}

function nearestFloor(state: SimState, x: number, z: number): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestDist = Infinity;
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (!cell || (cell.t !== "ground" && cell.t !== "bridge")) continue;
    const center = cellCenter(index);
    const dist = Math.hypot(center.x - x, center.z - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = center;
    }
  }
  return best;
}

function centerIsPit(state: SimState, x: number, z: number): boolean {
  const index = cellIndexAt(x, z);
  return index !== null && state.cells[index]?.t === "pit";
}

function centerIsWall(state: SimState, x: number, z: number): boolean {
  const index = cellIndexAt(x, z);
  return index !== null && state.cells[index]?.t === "wall";
}

function outsideGrid(x: number, z: number): boolean {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  return !inGrid(i, k);
}

function minionProbe(state: SimState): (x: number, z: number) => boolean {
  return (x, z) =>
    destinationBlocked(
      x,
      z,
      MINION_RADIUS,
      (i, k) => cellAt(state, i, k)?.t === "pit",
      (i, k) => cellAt(state, i, k)?.t === "wall",
      null,
    );
}

function stepBoss(state: SimState): { fx: FxEvent[]; shake: boolean } {
  const boss = state.boss;
  const fx: FxEvent[] = [];
  let shake = false;
  if (!boss.alive) {
    if (state.tick < boss.respawnAt) return { fx, shake };
    reviveBoss(boss, state.tick);
  }

  const nearest = nearestActor(state);
  if (nearest) {
    const dx = nearest.x - boss.x;
    const dz = nearest.z - boss.z;
    const dist = Math.hypot(dx, dz);
    const hold = PLAYER_RADIUS + BOSS_RADIUS + 0.08;
    if (dist > hold) {
      const step = Math.min(BOSS_SPEED * TICK_DT, dist - hold);
      const scale = step / dist;
      const mx = dx * scale;
      const mz = dz * scale;
      boss.yaw = Math.atan2(mx, mz);
      const moved = slide(boss.x, boss.z, mx, mz, bossProbe(state));
      boss.x = moved.x;
      boss.z = moved.z;
    } else if (dist > 0.001) {
      boss.yaw = Math.atan2(dx, dz);
    }
  }

  const target = nearestActor(state);
  if (!boss.telegraph && state.tick >= boss.nextAttackAt && target) {
    const reach = Math.hypot(target.x - boss.x, target.z - boss.z);
    if (reach <= BOSS_AGGRO_RANGE) {
      boss.telegraph = {
        x: target.x,
        z: target.z,
        radius: BOSS_STRIKE_RADIUS,
        strikeAt: state.tick + BOSS_WINDUP,
        struck: false,
      };
      boss.nextAttackAt = state.tick + BOSS_ATTACK_PERIOD;
    }
  }

  const telegraph = boss.telegraph;
  if (telegraph && !telegraph.struck && state.tick >= telegraph.strikeAt) {
    telegraph.struck = true;
    for (const actor of state.actors) {
      const dist = Math.hypot(actor.x - telegraph.x, actor.z - telegraph.z);
      if (dist > telegraph.radius) continue;
      fx.push({ x: actor.x, z: actor.z, amount: PLAYER_STRIKE_DAMAGE, heavy: true, cell: null });
      shake = true;
    }
  }
  if (boss.telegraph && boss.telegraph.struck && state.tick >= boss.telegraph.strikeAt + BOSS_STRIKE_LINGER) {
    boss.telegraph = null;
  }
  return { fx, shake };
}

function reviveBoss(boss: Boss, tick: number): void {
  boss.x = BOSS_SPAWN_X;
  boss.z = BOSS_SPAWN_Z;
  boss.yaw = 0;
  boss.hp = BOSS_HP;
  boss.maxHp = BOSS_HP;
  boss.alive = true;
  boss.respawnAt = 0;
  boss.flashUntil = 0;
  boss.nextAttackAt = tick + BOSS_ATTACK_PERIOD;
  boss.telegraph = null;
}

function hurtBoss(boss: Boss, amount: number, tick: number): boolean {
  if (!boss.alive) return false;
  boss.hp -= amount;
  boss.flashUntil = tick + BOSS_FLASH_TICKS;
  if (boss.hp <= 0) {
    boss.hp = 0;
    boss.alive = false;
    boss.respawnAt = tick + BOSS_RESPAWN;
    boss.telegraph = null;
  }
  return true;
}

function bossOnFire(state: SimState): boolean {
  if (!state.boss.alive) return false;
  const index = cellIndexAt(state.boss.x, state.boss.z);
  if (index === null) return false;
  const cell = state.cells[index];
  return !!cell && (cell.t === "ground" || cell.t === "bridge") && cell.fire !== null;
}

function nearestActor(state: SimState): Actor | null {
  let nearest: Actor | null = null;
  let best = Infinity;
  for (const actor of state.actors) {
    const dist = Math.hypot(actor.x - state.boss.x, actor.z - state.boss.z);
    if (dist < best) {
      best = dist;
      nearest = actor;
    }
  }
  return nearest;
}

function slide(
  x: number,
  z: number,
  dx: number,
  dz: number,
  probe: (x: number, z: number) => boolean,
): { x: number; z: number } {
  if (!probe(x + dx, z + dz)) return { x: x + dx, z: z + dz };
  if (!probe(x + dx, z)) return { x: x + dx, z };
  if (!probe(x, z + dz)) return { x, z: z + dz };
  return { x, z };
}

function playerProbe(state: SimState): (x: number, z: number) => boolean {
  return (x, z) =>
    destinationBlocked(
      x,
      z,
      PLAYER_RADIUS,
      (i, k) => cellAt(state, i, k)?.t === "pit",
      (i, k) => cellAt(state, i, k)?.t === "wall",
      state.boss,
    );
}

function bossProbe(state: SimState): (x: number, z: number) => boolean {
  return (x, z) =>
    destinationBlocked(x, z, BOSS_RADIUS, (i, k) => cellAt(state, i, k)?.t === "pit", (i, k) => cellAt(state, i, k)?.t === "wall", null);
}

function cellAt(state: SimState, i: number, k: number): Cell | undefined {
  if (!inGrid(i, k)) return undefined;
  return state.cells[i + k * GRID_SIZE];
}

function destinationBlocked(
  x: number,
  z: number,
  radius: number,
  isPit: (i: number, k: number) => boolean,
  isWall: (i: number, k: number) => boolean,
  boss: { x: number; z: number; alive: boolean } | null,
): boolean {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  if (!inGrid(i, k)) return true;
  if (isPit(i, k)) return true;
  const i0 = Math.max(0, Math.floor(x - radius - GRID_ORIGIN));
  const i1 = Math.min(GRID_SIZE - 1, Math.floor(x + radius - GRID_ORIGIN));
  const k0 = Math.max(0, Math.floor(z - radius - GRID_ORIGIN));
  const k1 = Math.min(GRID_SIZE - 1, Math.floor(z + radius - GRID_ORIGIN));
  for (let kk = k0; kk <= k1; kk += 1) {
    for (let ii = i0; ii <= i1; ii += 1) {
      if (isWall(ii, kk) && circleHitsCell(x, z, radius, ii, kk)) return true;
    }
  }
  if (boss?.alive) {
    const reach = radius + BOSS_RADIUS;
    const dx = x - boss.x;
    const dz = z - boss.z;
    if (dx * dx + dz * dz <= reach * reach) return true;
  }
  return false;
}

function playerCoversCell(state: SimState, index: number): boolean {
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  for (const actor of state.actors) {
    if (circleHitsCell(actor.x, actor.z, PLAYER_RADIUS, i, k)) return true;
  }
  return false;
}

function circleHitsCell(x: number, z: number, radius: number, i: number, k: number): boolean {
  const minX = GRID_ORIGIN + i;
  const maxX = minX + 1;
  const minZ = GRID_ORIGIN + k;
  const maxZ = minZ + 1;
  const qx = Math.max(minX, Math.min(maxX, x));
  const qz = Math.max(minZ, Math.min(maxZ, z));
  const dx = x - qx;
  const dz = z - qz;
  return dx * dx + dz * dz <= radius * radius;
}

function bossHitsCell(boss: Boss, index: number): boolean {
  if (!boss.alive) return false;
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  const bi = Math.floor(boss.x - GRID_ORIGIN);
  const bk = Math.floor(boss.z - GRID_ORIGIN);
  if (bi === i && bk === k) return true;
  const center = cellCenter(index);
  return Math.hypot(boss.x - center.x, boss.z - center.z) < BOSS_RADIUS + 0.5;
}

function cellsAhead(actor: Actor, steps: number[]): number[] {
  const i = Math.floor(actor.x - GRID_ORIGIN);
  const k = Math.floor(actor.z - GRID_ORIGIN);
  const { di, dk } = cardinal(actor.yaw);
  const indexes: number[] = [];
  for (const step of steps) {
    const ni = i + di * step;
    const nk = k + dk * step;
    if (!inGrid(ni, nk)) continue;
    indexes.push(ni + nk * GRID_SIZE);
  }
  return indexes;
}

function cardinal(yaw: number): { di: number; dk: number } {
  const sx = Math.sin(yaw);
  const sz = Math.cos(yaw);
  if (Math.abs(sz) >= Math.abs(sx)) return { di: 0, dk: sz >= 0 ? 1 : -1 };
  return { di: sx >= 0 ? 1 : -1, dk: 0 };
}

function manhattan(a: number, b: number): number {
  const ai = a % GRID_SIZE;
  const ak = Math.floor(a / GRID_SIZE);
  const bi = b % GRID_SIZE;
  const bk = Math.floor(b / GRID_SIZE);
  return Math.abs(ai - bi) + Math.abs(ak - bk);
}
