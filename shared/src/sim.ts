import { PLAYER_RADIUS, TICK_DT, stepMovement } from "./move";

export const GRID_SIZE = 16;
export const GRID_ORIGIN = -8;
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

export type Role = "shatter" | "ember" | "builder";

export type Fire = { until: number; ignited: number; source: number };

export type Cell =
  | { t: "ground"; fire: Fire | null }
  | { t: "pit" }
  | { t: "wall" }
  | { t: "bridge"; fire: Fire | null };

export type Actor = { id: string; x: number; z: number; yaw: number; role: Role; cd: number };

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
  telegraph: null | { x: number; z: number; radius: number; strikeAt: number; struck: boolean };
};

export type SimState = { tick: number; cells: Cell[]; actors: Actor[]; boss: Boss };

export type TickCommand = { id: string; moveX: number; moveZ: number; cast: boolean };

export type FxEvent = { x: number; z: number; amount: number; heavy: boolean; cell: number | null };

export type TickResult = { state: SimState; fx: FxEvent[]; shake: boolean };

export type TileCode = 0 | 1 | 2 | 3 | 4 | 5;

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

export function simulateTick(state: SimState, commands: TickCommand[]): TickResult {
  const next = cloneState(state);
  const fx: FxEvent[] = [];
  let shake = false;
  next.tick += 1;
  const tick = next.tick;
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
    if (actor.cd > 0) actor.cd -= 1;
    if (!command?.cast || actor.cd !== 0) continue;
    actor.cd = SKILL_COOLDOWN;
    const cast = applyCast(next, actor, fx);
    if (cast.shake) shake = true;
  }

  if (bossOnFire(next) && tick % FIRE_DAMAGE_PERIOD === 0) {
    if (hurtBoss(next.boss, FIRE_DAMAGE, tick)) {
      fx.push({ x: next.boss.x, z: next.boss.z, amount: FIRE_DAMAGE, heavy: false, cell: null });
    }
  }

  const bossFx = stepBoss(next);
  fx.push(...bossFx.fx);
  if (bossFx.shake) shake = true;

  return { state: next, fx, shake };
}

export function encodeTiles(cells: Cell[]): TileCode[] {
  const tiles: TileCode[] = [];
  for (const cell of cells) {
    if (cell.t === "pit") tiles.push(1);
    else if (cell.t === "wall") tiles.push(2);
    else if (cell.t === "bridge") tiles.push(cell.fire ? 5 : 3);
    else tiles.push(cell.fire ? 4 : 0);
  }
  return tiles;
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
    (i, k) => tiles[i + k * GRID_SIZE] === 1,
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
  for (const index of targets) {
    if (!toPit(state.cells, index)) continue;
    const center = cellCenter(index);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index });
  }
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
      if (state.cells[index]?.t !== "pit") break;
      state.cells[index] = { t: "bridge", fire: null };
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
  let damaged = false;
  for (const index of raised) {
    if (damaged || !bossHitsCell(state.boss, index)) continue;
    if (!hurtBoss(state.boss, WALL_DAMAGE, state.tick)) continue;
    damaged = true;
    fx.push({ x: state.boss.x, z: state.boss.z, amount: WALL_DAMAGE, heavy: true, cell: null });
  }
  return { shake: damaged };
}

function toPit(cells: Cell[], index: number): boolean {
  const cell = cells[index];
  if (!cell || (cell.t !== "ground" && cell.t !== "bridge" && cell.t !== "wall")) return false;
  cells[index] = { t: "pit" };
  return true;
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

function cellIndexAt(x: number, z: number): number | null {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  if (!inGrid(i, k)) return null;
  return i + k * GRID_SIZE;
}

function cellCenter(index: number): { x: number; z: number } {
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  return { x: GRID_ORIGIN + i + 0.5, z: GRID_ORIGIN + k + 0.5 };
}

function manhattan(a: number, b: number): number {
  const ai = a % GRID_SIZE;
  const ak = Math.floor(a / GRID_SIZE);
  const bi = b % GRID_SIZE;
  const bk = Math.floor(b / GRID_SIZE);
  return Math.abs(ai - bi) + Math.abs(ak - bk);
}

function inGrid(i: number, k: number): boolean {
  return i >= 0 && k >= 0 && i < GRID_SIZE && k < GRID_SIZE;
}
