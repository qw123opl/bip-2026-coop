import {
  CAST_WINDUP_TICKS,
  IMPACT,
  MINION_ATTACK_PERIOD,
  MINION_ATTACK_RANGE,
  MINION_FLASH_TICKS,
  MINION_STRIKE_DAMAGE,
  MINION_STRIKE_RADIUS,
  MINION_TELEGRAPH_TICKS,
  aimAxis,
  circleHits,
  planCast,
  stronger,
  type AimPoint,
  type Impact,
} from "./combat";
import { GRID_ORIGIN, GRID_SIZE, cellCenter, cellIndexAt, inGrid } from "./grid";
import { PLAYER_RADIUS, TICK_DT, TICK_RATE, stepMovement } from "./move";
import {
  ASH_TICKS,
  DEFAULT_RIFT_CLOCK,
  ENEMY_CAP,
  MUD_RADIUS,
  PLAYER_MAX_HP,
  PURE_RADIUS,
  RIFT_LAYOUT,
  buildRifts,
  cellsWithin,
  riftView,
  secondsAt,
  spawnCandidates,
  touchesRift,
  type Rift,
  type RiftClock,
  type RiftSpec,
  type RiftView,
  type Victory,
} from "./rift";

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
export const LAVA_LIFE = 120;
export const LAVA_DAMAGE = 16;
export const LAVA_DAMAGE_PERIOD = 10;
export const SLAM_STUN_TICKS = 45;
export const SLAM_DAMAGE = 22;
export const FUNNEL_DAMAGE = 18;
export const FUNNEL_LOCK_TICKS = 30;
export const MINION_HP = 48;
export const RHINO_HP = MINION_HP * 3;
export const OOZE_HP = Math.round(MINION_HP * 0.6);
export const RHINO_AGGRO = 6;
export const RHINO_WINDUP_TICKS = Math.round(0.8 * TICK_RATE);
export const RHINO_SPEED = 6;
export const RHINO_CHARGE = 8;
export const RHINO_STUN_TICKS = 2 * TICK_RATE;
export const RHINO_OBSIDIAN_STUN_TICKS = 3 * TICK_RATE;
export const RHINO_OBSIDIAN_DAMAGE = 36;
export const RHINO_HIT_DAMAGE = 16;
export const RHINO_KNOCK = 1.5;
export const PARRY_KNOCK = 2;
export const PARRY_LEAD = RHINO_SPEED * 0.3;
export const OOZE_SPEED = 1.75;
export const OOZE_MAGMA_DAMAGE = 12;
export const MUD_TICKS = 8 * TICK_RATE;
export const MUD_QUENCH = 70;
export const RHINO_CAP = 2;
export const OOZE_CAP = 3;
export const SPAWN_CYCLE = ["grunt", "grunt", "ooze", "grunt", "rhino"] as const;
export const WALL_RISE_TICKS = 18;
export const HANDOFF_BEFORE_TICKS = 15;
export const HANDOFF_AFTER_TICKS = 30;
export const MAGMA_HEAT = 100;
export const HEAT_LOSS_PER_SEC = 8;
export const RUBBLE_CAP = 16;
export const RUBBLE_CELLS = 3;
export const RAIN_CELLS = 5;
export const RAIN_STUN_TICKS = 30;
export const BOUNCE_DISTANCE = 0.9;

export const COMBO_LABEL = { slam: "牆擊", lava: "熔岩", funnel: "漏斗" } as const;
export type ComboKind = keyof typeof COMBO_LABEL;

export const ROLE_LABEL = { builder: "岳坤", shatter: "裂川", ember: "焰璃" } as const;
export const SKILL_LABEL = { builder: "鎮山錘", shatter: "破壁", ember: "煉石" } as const;

export type Role = "shatter" | "ember" | "builder";
export type EnemyKind = (typeof SPAWN_CYCLE)[number];
export type RhinoAct =
  | { t: "seek" }
  | { t: "windup"; dx: number; dz: number; until: number }
  | { t: "charge"; dx: number; dz: number; left: number; struck: boolean };

export type BurnKind = "fire" | "lava";

export type Fire = {
  until: number;
  ignited: number;
  source: number;
  kind: BurnKind;
  announced: boolean;
};

export type Cell =
  | { t: "ground"; fire: Fire | null; rubbleUntil: number }
  | { t: "pit"; until: number }
  | { t: "wall"; readyAt: number; by: string }
  | { t: "bridge"; fire: Fire | null; until: number; rubbleUntil: number }
  | { t: "rubble"; born: number; kind: "stone" | "obsidian" }
  | { t: "magma"; heat: number; bank: number; born: number; by: string }
  | { t: "shell" }
  | { t: "obsidian"; thick: boolean }
  | { t: "mud"; until: number };

export type Cooldowns = Record<Role, number>;

export type Actor = {
  id: string;
  x: number;
  z: number;
  yaw: number;
  role: Role;
  cd: Cooldowns;
  hp: number;
  maxHp: number;
  pureStay: number;
  shove?: { vx: number; vz: number; ticks: number } | null;
};

export type SlideCause = "shatter" | "wall";

export type MinionSlide = { vx: number; vz: number; ticks: number; by: SlideCause; tagged: boolean };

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
  hp: number;
  stunUntil: number;
  comboLock: number;
  ashUntil: number;
  kind: EnemyKind;
  act: RhinoAct;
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
  combos: number;
  rubbleClock: number;
  rifts: Rift[];
  clock: RiftClock;
  layout: RiftSpec[];
  victory: Victory | null;
  brood: number;
  proof: BeastProof | null;
};

/** Dev-only set pieces. A player standing on a watch mark starts that beat. */
type BeastProof = {
  coolIndex: number;
  lureIndex: number;
  igniteIndex: number;
  mudIndex: number;
  rhinoWatch: { x: number; z: number };
  wallWatch: { x: number; z: number };
  coolWatch: { x: number; z: number };
  burnWatch: { x: number; z: number };
  rhinoArmed: number;
  wallArmed: boolean;
  coolArmed: boolean;
  burnArmed: number;
};

export type TickCommand = { id: string; moveX: number; moveZ: number; cast: boolean; aim?: AimPoint | null };

export type FxKind =
  | "shatter"
  | "ember"
  | "builder"
  | "strike"
  | "pit"
  | "handoff"
  | "soft"
  | "seal"
  | "mud"
  | "ash"
  | "victory"
  | ComboKind;

export type FxEvent = {
  x: number;
  z: number;
  amount: number;
  heavy: boolean;
  cell: number | null;
  kind?: FxKind;
  dx?: number;
  dz?: number;
};

export type TickResult = { state: SimState; fx: FxEvent[]; impact: Impact };

export type TileCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;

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

export function createMatch(options?: {
  clock?: RiftClock;
  layout?: readonly RiftSpec[];
  proof?: boolean;
  crowd?: boolean;
}): SimState {
  const cells: Cell[] = [];
  for (let n = 0; n < GRID_SIZE * GRID_SIZE; n += 1) {
    cells.push({ t: "ground", fire: null, rubbleUntil: 0 });
  }
  const clock = options?.clock ?? DEFAULT_RIFT_CLOCK;
  const proof = options?.proof === true;
  const layout = [...(proof ? [] : (options?.layout ?? RIFT_LAYOUT))];
  const state: SimState = {
    tick: 0,
    cells,
    actors: [],
    minions: MINION_SPAWNS.slice(0, MINION_COUNT).map((spot, index) => makeMinion(index + 1, spot.x, spot.z)),
    rubbleClock: 0,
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
    combos: 0,
    rifts: buildRifts(layout, clock),
    clock,
    layout,
    victory: null,
    brood: 0,
    proof: null,
  };
  if (proof) stampBeastProof(state);
  else if (options?.crowd) stampCrowd(state);
  return state;
}

export function restartMatch(state: SimState): SimState {
  const fresh = createMatch({ clock: state.clock, layout: state.layout, proof: state.proof !== null });
  fresh.actors = state.actors.map((actor) => ({
    ...actor,
    hp: actor.maxHp,
    pureStay: 0,
    shove: null,
    cd: emptyCooldowns(),
  }));
  return fresh;
}

export function addActor(
  state: SimState,
  actor: Omit<Actor, "hp" | "maxHp" | "pureStay"> & Partial<Pick<Actor, "hp" | "maxHp" | "pureStay">>,
): SimState {
  const next = cloneState(state);
  next.actors.push({
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    pureStay: 0,
    shove: null,
    ...actor,
  });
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
  let impact: Impact = IMPACT.none;
  next.tick += 1;
  const tick = next.tick;
  recoverCells(next);
  coolMagma(next);
  clearExpiredFire(next.cells, tick);
  impact = stronger(impact, spreadFire(next, fx));

  const byId = new Map<string, TickCommand>();
  for (const command of commands) byId.set(command.id, command);

  for (const actor of next.actors) {
    const command = byId.get(actor.id);
    const shove = actor.shove;
    if (shove && shove.ticks > 0) {
      const moved = slide(actor.x, actor.z, shove.vx, shove.vz, playerProbe(next));
      actor.x = moved.x;
      actor.z = moved.z;
      shove.ticks -= 1;
      if (shove.ticks <= 0) actor.shove = null;
    } else {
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
    }
    for (const role of ["shatter", "ember", "builder"] as const) {
      if (actor.cd[role] > 0) actor.cd[role] -= 1;
    }
    if (!command?.cast || actor.cd[actor.role] !== 0) continue;
    actor.cd[actor.role] = SKILL_COOLDOWN;
    const isPit = (index: number) => next.cells[index]?.t === "pit";
    const plan = planCast(actor.role, actor.x, actor.z, actor.yaw, command.aim ?? null, isPit);
    next.casts.push({
      actorId: actor.id,
      role: actor.role,
      aimX: plan.aimX,
      aimZ: plan.aimZ,
      cells: plan.cells,
      resolveAt: tick + CAST_WINDUP_TICKS,
    });
  }

  impact = stronger(impact, resolveCasts(next, fx));
  regenOnPure(next);

  const burn = standingBurn(next);
  if (burn && tick % burn.period === 0) {
    if (hurtBoss(next.boss, burn.damage, tick)) {
      fx.push({ x: next.boss.x, z: next.boss.z, amount: burn.damage, heavy: false, cell: null, kind: "ember" });
    }
  }

  impact = stronger(impact, stepMinions(next, fx));
  stepProof(next);
  resolveMud(next);
  impact = stronger(impact, stepRifts(next, fx));
  if (resolveBossPit(next, fx)) impact = stronger(impact, IMPACT.pit);
  impact = stronger(impact, stepBoss(next, fx));

  return { state: next, fx, impact };
}

export function encodeTiles(cells: Cell[], tick = 0): TileCode[] {
  const tiles: TileCode[] = [];
  for (const cell of cells) {
    if (cell.t === "pit") tiles.push(cellWarns(cell.until, tick) ? 6 : 1);
    else if (cell.t === "wall") tiles.push(2);
    else if (cell.t === "rubble") tiles.push(cell.kind === "obsidian" ? 13 : 12);
    else if (cell.t === "magma") tiles.push(14);
    else if (cell.t === "shell") tiles.push(15);
    else if (cell.t === "obsidian") tiles.push(cell.thick ? 17 : 16);
    else if (cell.t === "mud") tiles.push(18);
    else if (cell.t === "bridge") {
      const warn = cellWarns(cell.until, tick);
      const lava = cell.fire?.kind === "lava";
      if (lava && warn) tiles.push(11);
      else if (lava) tiles.push(10);
      else if (cell.fire && warn) tiles.push(8);
      else if (cell.fire) tiles.push(5);
      else if (warn) tiles.push(7);
      else tiles.push(3);
    } else tiles.push(cell.fire?.kind === "lava" ? 9 : cell.fire ? 4 : 0);
  }
  return tiles;
}

function cellWarns(until: number, tick: number): boolean {
  return until - tick <= PIT_WARN_TICKS && until - tick > 0;
}

export function isPitTile(tile: TileCode | undefined): boolean {
  return tile === 1 || tile === 6;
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
    (i, k) => isPitTile(tiles[i + k * GRID_SIZE]),
    (i, k) => {
      const tile = tiles[i + k * GRID_SIZE];
      return tile === 2 || tile === 16 || tile === 17;
    },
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

function spreadFire(state: SimState, fx: FxEvent[]): Impact {
  const tick = state.tick;
  const seeds: Array<{ index: number; source: number; lava: boolean }> = [];
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (!openCell(cell) || !cell.fire) continue;
    if (tick - cell.fire.ignited !== FIRE_SPREAD_AGE) continue;
    seeds.push({ index, source: cell.fire.source, lava: cell.fire.kind === "lava" });
  }
  let impact: Impact = IMPACT.none;
  for (const seed of seeds) {
    const i = seed.index % GRID_SIZE;
    const k = Math.floor(seed.index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      const ni = i + di;
      const nk = k + dk;
      if (!inGrid(ni, nk)) continue;
      const index = ni + nk * GRID_SIZE;
      if (manhattan(index, seed.source) > FIRE_SPREAD_RANGE) continue;
      const fire = ignite(state.cells, index, tick, seed.source, seed.lava);
      if (!fire || fire.kind !== "lava") continue;
      if (announceLava(state, fx, fire)) impact = stronger(impact, IMPACT.heavy);
    }
  }
  return impact;
}

function ignite(cells: Cell[], index: number, tick: number, source: number, forceLava: boolean): Fire | null {
  const cell = cells[index];
  if (!openCell(cell) || cell.fire) return null;
  const lava = forceLava || lavaEligible(cells, index, tick);
  const fire: Fire = {
    until: tick + (lava ? LAVA_LIFE : FIRE_LIFE),
    ignited: tick,
    source,
    kind: lava ? "lava" : "fire",
    announced: false,
  };
  cell.fire = fire;
  return fire;
}

function openCell(cell: Cell | undefined): cell is Extract<Cell, { t: "ground" | "bridge" }> {
  return !!cell && (cell.t === "ground" || cell.t === "bridge");
}

function lavaEligible(cells: Cell[], index: number, tick: number): boolean {
  const cell = cells[index];
  if (openCell(cell) && cell.rubbleUntil > tick) return true;
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  for (const [di, dk] of NEIGHBORS) {
    const ni = i + di;
    const nk = k + dk;
    if (!inGrid(ni, nk)) continue;
    if (cells[ni + nk * GRID_SIZE]?.t === "pit") return true;
  }
  return false;
}

function announceLava(state: SimState, fx: FxEvent[], fire: Fire): boolean {
  const source = state.cells[fire.source];
  const sourceFire = openCell(source) ? source.fire : null;
  if (fire.announced || sourceFire?.announced) {
    fire.announced = true;
    return false;
  }
  fire.announced = true;
  if (sourceFire) sourceFire.announced = true;
  const spot = cellCenter(fire.source);
  noteCombo(state, fx, "lava", spot.x, spot.z, 0);
  return true;
}

function noteCombo(state: SimState, fx: FxEvent[], kind: ComboKind, x: number, z: number, amount: number): void {
  state.combos += 1;
  fx.push({ x, z, amount, heavy: true, cell: null, kind });
}

function resolveCasts(state: SimState, fx: FxEvent[]): Impact {
  let impact: Impact = IMPACT.none;
  const waiting: ScheduledCast[] = [];
  for (const cast of state.casts) {
    if (cast.resolveAt > state.tick) {
      waiting.push(cast);
      continue;
    }
    const caster = state.actors.find((actor) => actor.id === cast.actorId);
    if (caster) impact = stronger(impact, applyCast(state, cast, caster, fx));
  }
  state.casts = waiting;
  return impact;
}

function applyCast(state: SimState, cast: ScheduledCast, caster: Actor, fx: FxEvent[]): Impact {
  if (cast.role === "shatter") return castShatter(state, cast.cells, caster, fx);
  if (cast.role === "ember") return castEmber(state, cast.cells, caster, fx);
  return castBuilder(state, cast.cells, caster, fx);
}

function castShatter(state: SimState, targets: number[], caster: Actor, fx: FxEvent[]): Impact {
  const structures = targets.filter((index) => breakable(state.cells[index]));
  if (structures.length === 0) {
    knockMinions(state, caster, targets);
    return strikeBoss(state, targets, SHATTER_DAMAGE, fx, "shatter");
  }
  let refundBuilder: string | null = null;
  for (const index of structures) {
    const cell = state.cells[index];
    if (cell?.t === "wall" && inHandoff(cell.readyAt, state.tick)) refundBuilder = cell.by;
  }
  const handoff = refundBuilder !== null;
  const source = structures[0] ?? targets[0];
  if (source === undefined) return IMPACT.none;
  const origin = cellCenter(source);
  const axis = aimAxis(origin.x - caster.x, origin.z - caster.z, caster.yaw);
  const span = handoff ? RAIN_CELLS : RUBBLE_CELLS;
  const landed: number[] = [];
  let stepI = source % GRID_SIZE;
  let stepK = Math.floor(source / GRID_SIZE);
  for (let n = 0; n < span; n += 1) {
    if (!inGrid(stepI, stepK)) break;
    const index = stepI + stepK * GRID_SIZE;
    const kind = state.cells[index]?.t === "obsidian" ? "obsidian" : "stone";
    if (placeRubble(state, index, kind)) landed.push(index);
    stepI += axis.di;
    stepK += axis.dk;
  }
  for (const index of structures) {
    if (state.cells[index]?.t === "wall" || state.cells[index]?.t === "obsidian" || state.cells[index]?.t === "shell") {
      const kind = state.cells[index]?.t === "obsidian" ? "obsidian" : "stone";
      if (placeRubble(state, index, kind)) landed.push(index);
    }
  }
  enforceRubbleCap(state);
  if (handoff && refundBuilder) {
    halveCooldown(state, refundBuilder, "builder");
    stunLanding(state, landed);
    noteHandoff(fx, origin.x, origin.z, source);
  }
  for (const index of landed) {
    const center = cellCenter(index);
    fx.push({
      x: center.x,
      z: center.z,
      amount: 0,
      heavy: false,
      cell: index,
      kind: "shatter",
      dx: axis.di,
      dz: axis.dk,
    });
  }
  knockMinions(state, caster, landed.length > 0 ? landed : targets);
  return strikeBoss(state, targets, SHATTER_DAMAGE, fx, "shatter");
}

function castEmber(state: SimState, targets: number[], caster: Actor, fx: FxEvent[]): Impact {
  const index = targets[0];
  if (index === undefined) return IMPACT.none;
  const rubble = state.cells[index];
  if (rubble?.t === "rubble" && rubble.kind === "stone") {
    const blob = connectedStone(state, index);
    const heat = MAGMA_HEAT / blob.length;
    for (const cell of blob) {
      state.cells[cell] = { t: "magma", heat, bank: 0, born: state.tick, by: caster.id };
    }
    const center = cellCenter(index);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index, kind: "ember" });
    noteCombo(state, fx, "lava", center.x, center.z, 0);
    return IMPACT.heavy;
  }
  const fire = ignite(state.cells, index, state.tick, index, false);
  if (!fire) return IMPACT.none;
  const center = cellCenter(index);
  fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index, kind: "ember" });
  if (fire.kind !== "lava" || !announceLava(state, fx, fire)) return IMPACT.none;
  return IMPACT.heavy;
}

/** A pit under the first planned cell bridges the planned line. Otherwise the planned cells rise as walls. */
function castBuilder(state: SimState, targets: number[], caster: Actor, fx: FxEvent[]): Impact {
  parryChargers(state, targets);
  const first = targets[0];
  if (first === undefined) return IMPACT.none;
  if (state.cells[first]?.t === "pit") {
    for (const index of targets) {
      const pit = state.cells[index];
      if (pit?.t !== "pit") break;
      state.cells[index] = { t: "bridge", fire: null, until: pit.until, rubbleUntil: 0 };
      const center = cellCenter(index);
      fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index, kind: "builder" });
    }
    return IMPACT.none;
  }
  if (state.cells[first]?.t === "magma") {
    if (playerCoversCell(state, first)) return IMPACT.none;
    const magma = state.cells[first];
    const thick = inHandoff(magma.born, state.tick);
    state.cells[first] = { t: "obsidian", thick };
    if (thick) {
      halveCooldown(state, magma.by, "ember");
      noteHandoff(fx, cellCenter(first).x, cellCenter(first).z, first);
    }
    const center = cellCenter(first);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: first, kind: "builder" });
    const sealed = considerSeal(state, first, thick, fx);
    return stronger(thick ? IMPACT.heavy : IMPACT.none, sealed);
  }
  if (state.cells[first]?.t !== "ground") return IMPACT.none;
  const raised: number[] = [];
  for (const index of targets) {
    if (state.cells[index]?.t !== "ground") continue;
    if (playerCoversCell(state, index)) continue;
    state.cells[index] = { t: "wall", readyAt: state.tick + WALL_RISE_TICKS, by: caster.id };
    raised.push(index);
    const center = cellCenter(index);
    fx.push({ x: center.x, z: center.z, amount: 0, heavy: false, cell: index, kind: "builder" });
  }
  const center = cellCenter(first);
  pushMinionsFromWalls(state, aimAxis(center.x - caster.x, center.z - caster.z, caster.yaw), raised);
  let damaged = false;
  for (const index of raised) {
    if (damaged || !bossHitsCell(state.boss, index)) continue;
    if (!hurtBoss(state.boss, WALL_DAMAGE, state.tick)) continue;
    damaged = true;
    fx.push({ x: state.boss.x, z: state.boss.z, amount: WALL_DAMAGE, heavy: true, cell: null, kind: "builder" });
  }
  return damaged ? IMPACT.heavy : IMPACT.none;
}

function breakable(cell: Cell | undefined): boolean {
  return cell?.t === "wall" || cell?.t === "obsidian" || cell?.t === "shell";
}

function inHandoff(doneAt: number, tick: number): boolean {
  return tick >= doneAt - HANDOFF_BEFORE_TICKS && tick <= doneAt + HANDOFF_AFTER_TICKS;
}

function halveCooldown(state: SimState, actorId: string, role: Role): void {
  const actor = state.actors.find((item) => item.id === actorId);
  if (!actor) return;
  actor.cd[role] = Math.floor(actor.cd[role] / 2);
}

function noteHandoff(fx: FxEvent[], x: number, z: number, cell: number): void {
  fx.push({ x, z, amount: 0, heavy: true, cell, kind: "handoff" });
}

function placeRubble(state: SimState, index: number, kind: "stone" | "obsidian"): boolean {
  const cell = state.cells[index];
  if (!cell) return false;
  if (cell.t !== "ground" && cell.t !== "shell" && cell.t !== "wall" && cell.t !== "obsidian") return false;
  state.rubbleClock += 1;
  state.cells[index] = { t: "rubble", born: state.rubbleClock, kind };
  return true;
}

function enforceRubbleCap(state: SimState): void {
  while (countRubble(state) > RUBBLE_CAP) {
    let oldest = -1;
    let born = Infinity;
    for (let index = 0; index < state.cells.length; index += 1) {
      const cell = state.cells[index];
      if (cell?.t !== "rubble" || cell.born >= born) continue;
      born = cell.born;
      oldest = index;
    }
    if (oldest < 0) return;
    state.cells[oldest] = { t: "ground", fire: null, rubbleUntil: 0 };
  }
}

function countRubble(state: SimState): number {
  let total = 0;
  for (const cell of state.cells) if (cell.t === "rubble") total += 1;
  return total;
}

function connectedStone(state: SimState, start: number): number[] {
  const seen = new Set<number>();
  const pending = [start];
  const blob: number[] = [];
  while (pending.length > 0) {
    const index = pending.pop();
    if (index === undefined || seen.has(index)) continue;
    seen.add(index);
    const cell = state.cells[index];
    if (cell?.t !== "rubble" || cell.kind !== "stone") continue;
    blob.push(index);
    const i = index % GRID_SIZE;
    const k = Math.floor(index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      const ni = i + di;
      const nk = k + dk;
      if (!inGrid(ni, nk)) continue;
      pending.push(ni + nk * GRID_SIZE);
    }
  }
  return blob;
}

function stunLanding(state: SimState, cells: number[]): void {
  for (const minion of state.minions) {
    if (!minion.alive) continue;
    for (const index of cells) {
      const spot = cellCenter(index);
      if (Math.hypot(minion.x - spot.x, minion.z - spot.z) > 0.55) continue;
      minion.stunUntil = state.tick + RAIN_STUN_TICKS;
      minion.flashUntil = minion.stunUntil;
    }
  }
}

function strikeBoss(state: SimState, targets: number[], damage: number, fx: FxEvent[], kind: FxKind): Impact {
  let overlaps = false;
  for (const index of targets) {
    if (bossHitsCell(state.boss, index)) overlaps = true;
  }
  if (!overlaps || !hurtBoss(state.boss, damage, state.tick)) return IMPACT.none;
  fx.push({ x: state.boss.x, z: state.boss.z, amount: damage, heavy: true, cell: null, kind });
  return IMPACT.heavy;
}

function coolMagma(state: SimState): void {
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (cell?.t !== "magma") continue;
    cell.bank += HEAT_LOSS_PER_SEC;
    if (cell.bank >= TICK_RATE) {
      cell.bank -= TICK_RATE;
      cell.heat -= 1;
    }
    if (cell.heat <= 0) state.cells[index] = { t: "shell" };
  }
}

export function pureCells(state: SimState): number[] {
  return cellsWithin(
    state.rifts.filter((rift) => rift.phase === "sealed").flatMap((rift) => rift.cells),
    PURE_RADIUS,
  );
}

export function warnCells(state: SimState): number[] {
  return cellsWithin(
    state.rifts.filter((rift) => rift.phase === "warning").flatMap((rift) => rift.cells),
    MUD_RADIUS,
  );
}

export function riftViews(state: SimState): RiftView[] {
  return state.rifts.map(riftView);
}

function pureIndex(state: SimState): Set<number> {
  return new Set(pureCells(state));
}

function hpFor(kind: EnemyKind): number {
  if (kind === "rhino") return RHINO_HP;
  if (kind === "ooze") return OOZE_HP;
  return MINION_HP;
}

const PROOF_HOLD = 1_000_000;

function stampCrowd(state: SimState): void {
  state.boss.alive = false;
  state.boss.hp = 0;
  state.boss.respawnAt = PROOF_HOLD;
  state.rifts = [];
  const kinds: EnemyKind[] = [
    "grunt",
    "grunt",
    "grunt",
    "grunt",
    "grunt",
    "grunt",
    "grunt",
    "rhino",
    "rhino",
    "ooze",
    "ooze",
    "ooze",
  ];
  state.minions = kinds.map((kind, index) => {
    const angle = (index / kinds.length) * Math.PI * 2;
    const body = makeMinion(index + 1, Math.cos(angle) * 4.2, Math.sin(angle) * 4.2, kind);
    body.stunUntil = PROOF_HOLD;
    body.yaw = angle;
    return body;
  });
  for (let n = 0; n < RUBBLE_CAP; n += 1) {
    const i = 2 + (n % 8);
    const k = 2 + Math.floor(n / 8);
    state.cells[i + k * GRID_SIZE] = { t: "rubble", born: n + 1, kind: "stone" };
  }
  state.rubbleClock = RUBBLE_CAP;
}

function stampBeastProof(state: SimState): void {
  state.boss.alive = false;
  state.boss.hp = 0;
  state.boss.respawnAt = PROOF_HOLD;
  state.cells[11 + 7 * GRID_SIZE] = { t: "obsidian", thick: false };
  for (const k of [8, 9, 10]) state.cells[4 + k * GRID_SIZE] = { t: "wall", readyAt: 0, by: "proof" };
  const lure = 6 + 9 * GRID_SIZE;
  state.cells[lure] = { t: "magma", heat: 100, bank: 0, born: 0, by: "proof-lure" };
  const cool = 13 + 13 * GRID_SIZE;
  state.cells[cool] = { t: "magma", heat: 50, bank: 0, born: 0, by: "proof-cool" };
  const mud = 13 + 2 * GRID_SIZE;
  state.cells[mud] = { t: "mud", until: PROOF_HOLD };
  const rhino = makeMinion(1, 3.5, -3.5, "rhino");
  rhino.act = { t: "windup", dx: 0, dz: 1, until: PROOF_HOLD };
  const wallOoze = makeMinion(2, -5.2, 1.5, "ooze");
  wallOoze.stunUntil = PROOF_HOLD;
  const coolOoze = makeMinion(3, 3.6, 5.5, "ooze");
  coolOoze.stunUntil = PROOF_HOLD;
  state.minions = [rhino, wallOoze, coolOoze];
  state.proof = {
    coolIndex: cool,
    lureIndex: lure,
    igniteIndex: 12 + 2 * GRID_SIZE,
    mudIndex: mud,
    rhinoWatch: { x: 4.8, z: -2 },
    wallWatch: { x: -4.8, z: -0.2 },
    coolWatch: { x: 5.5, z: 7 },
    burnWatch: { x: 5.5, z: -3.6 },
    rhinoArmed: 0,
    wallArmed: false,
    coolArmed: false,
    burnArmed: 0,
  };
}

function stepProof(state: SimState): void {
  const proof = state.proof;
  if (!proof) return;
  const cool = state.cells[proof.coolIndex];
  if (cool?.t === "magma" && cool.by === "proof-cool") {
    cool.heat = 50;
    cool.bank = 0;
  }
  const lure = state.cells[proof.lureIndex];
  if (lure?.t === "magma" && lure.by === "proof-lure") {
    lure.heat = 100;
    lure.bank = 0;
  }
  const rhino = state.minions.find((minion) => minion.id === 1);
  if (proof.rhinoArmed === 0 && nearWatch(state, proof.rhinoWatch)) {
    if (rhino?.act.t === "windup") rhino.act.until = state.tick + 45;
    proof.rhinoArmed = state.tick;
  }
  if (rhino && proof.rhinoArmed > 0 && rhino.act.t === "seek" && rhino.stunUntil > state.tick) {
    rhino.stunUntil = state.tick + PROOF_HOLD;
  }
  if (!proof.wallArmed && nearWatch(state, proof.wallWatch)) {
    const ooze = state.minions.find((minion) => minion.id === 2);
    if (ooze) ooze.stunUntil = state.tick;
    proof.wallArmed = true;
  }
  if (!proof.coolArmed && nearWatch(state, proof.coolWatch)) {
    const ooze = state.minions.find((minion) => minion.id === 3);
    if (ooze) ooze.stunUntil = state.tick;
    proof.coolArmed = true;
  }
  if (proof.burnArmed === 0 && nearWatch(state, proof.burnWatch)) proof.burnArmed = state.tick;
  else if (proof.burnArmed > 0 && state.tick >= proof.burnArmed + TICK_RATE) {
    const cell = state.cells[proof.igniteIndex];
    if (cell?.t === "ground") {
      state.cells[proof.igniteIndex] = { t: "magma", heat: 90, bank: 0, born: state.tick, by: "proof-hot" };
    }
    proof.burnArmed = -1;
  }
}

function nearWatch(state: SimState, watch: { x: number; z: number }): boolean {
  return state.actors.some((actor) => Math.hypot(actor.x - watch.x, actor.z - watch.z) < 0.7);
}

function makeMinion(id: number, x: number, z: number, kind: EnemyKind = "grunt"): Minion {
  return {
    id,
    x,
    z,
    yaw: 0,
    alive: true,
    respawnAt: 0,
    slide: null,
    nextAttackAt: 0,
    telegraph: null,
    flashUntil: 0,
    hp: hpFor(kind),
    stunUntil: 0,
    comboLock: 0,
    ashUntil: 0,
    kind,
    act: { t: "seek" },
  };
}

function stepRifts(state: SimState, fx: FxEvent[]): Impact {
  if (state.victory) return IMPACT.none;
  let room = state.minions.length;
  for (const rift of state.rifts) {
    if (rift.phase === "sealed") continue;
    if (rift.phase === "open" && state.tick >= rift.nextMudAt - state.clock.warnTicks) rift.phase = "warning";
    if (rift.phase === "warning" && state.tick >= rift.nextMudAt) {
      spewMud(state, rift, fx);
      rift.phase = "open";
      rift.nextMudAt += state.clock.mudTicks;
    }
    if (state.tick < rift.nextSpawnAt) continue;
    rift.nextSpawnAt += state.clock.spawnTicks;
    if (room >= ENEMY_CAP) continue;
    const pick = peekKind(state);
    if (spawnFromRift(state, rift, pick.kind)) {
      state.brood = pick.next;
      room += 1;
    }
  }
  return IMPACT.none;
}

function spewMud(state: SimState, rift: Rift, fx: FxEvent[]): void {
  for (const index of cellsWithin(rift.cells, MUD_RADIUS)) {
    const cell = state.cells[index];
    if (cell?.t !== "wall" && cell?.t !== "rubble" && cell?.t !== "magma" && cell?.t !== "shell" && cell?.t !== "mud") continue;
    state.cells[index] = { t: "ground", fire: null, rubbleUntil: 0 };
  }
  const origin = rift.cells[0];
  if (origin === undefined) return;
  const spot = cellCenter(origin);
  fx.push({ x: spot.x, z: spot.z, amount: 0, heavy: false, cell: origin, kind: "mud" });
}

function spawnFromRift(state: SimState, rift: Rift, kind: EnemyKind): boolean {
  const pure = pureIndex(state);
  const open = spawnCandidates(rift.cells).filter((index) => !pure.has(index));
  open.sort((left, right) => Number(rift.cells.includes(right)) - Number(rift.cells.includes(left)));
  let pick: number | null = null;
  for (const index of open) {
    const spot = cellCenter(index);
    const busy = state.minions.some((minion) => minion.alive && Math.hypot(minion.x - spot.x, minion.z - spot.z) < 0.35);
    if (!busy) {
      pick = index;
      break;
    }
    if (pick === null) pick = index;
  }
  if (pick === null) return false;
  const spot = cellCenter(pick);
  const id = state.minions.reduce((max, minion) => Math.max(max, minion.id), 0) + 1;
  state.minions.push(makeMinion(id, spot.x, spot.z, kind));
  return true;
}

function living(state: SimState, kind?: EnemyKind): number {
  let total = 0;
  for (const minion of state.minions) {
    if (!minion.alive || minion.ashUntil !== 0) continue;
    if (kind !== undefined && minion.kind !== kind) continue;
    total += 1;
  }
  return total;
}

function kindAllowed(state: SimState, kind: EnemyKind): boolean {
  if (kind === "rhino") return living(state, "rhino") < RHINO_CAP;
  if (kind === "ooze") return living(state, "ooze") < OOZE_CAP;
  return true;
}

function peekKind(state: SimState): { kind: EnemyKind; next: number } {
  for (let n = 0; n < SPAWN_CYCLE.length; n += 1) {
    const kind = SPAWN_CYCLE[(state.brood + n) % SPAWN_CYCLE.length] ?? "grunt";
    if (!kindAllowed(state, kind)) continue;
    return { kind, next: state.brood + n + 1 };
  }
  return { kind: "grunt", next: state.brood + 1 };
}

function considerSeal(state: SimState, cell: number, thick: boolean, fx: FxEvent[]): Impact {
  let impact: Impact = IMPACT.none;
  const spot = cellCenter(cell);
  for (const rift of state.rifts) {
    if (rift.phase === "sealed" || !touchesRift(rift.cells, cell)) continue;
    if (rift.size === "large" && !thick) {
      fx.push({ x: spot.x, z: spot.z, amount: 0, heavy: false, cell, kind: "soft" });
      impact = stronger(impact, IMPACT.light);
      continue;
    }
    rift.phase = "sealed";
    fx.push({ x: spot.x, z: spot.z, amount: 0, heavy: true, cell, kind: "seal" });
    impact = stronger(impact, IMPACT.heavy);
  }
  if (state.rifts.length > 0 && state.rifts.every((rift) => rift.phase === "sealed") && !state.victory) beginVictory(state, fx);
  return impact;
}

function beginVictory(state: SimState, fx: FxEvent[]): void {
  state.victory = { tick: state.tick, seconds: secondsAt(state.tick) };
  for (const minion of state.minions) {
    if (!minion.alive) continue;
    minion.ashUntil = state.tick + ASH_TICKS;
    minion.slide = null;
    minion.telegraph = null;
    fx.push({ x: minion.x, z: minion.z, amount: 0, heavy: false, cell: null, kind: "ash" });
  }
  fx.push({ x: 0, z: 0, amount: 0, heavy: true, cell: null, kind: "victory" });
}

function regenOnPure(state: SimState): void {
  const pure = pureIndex(state);
  for (const actor of state.actors) {
    const index = cellIndexAt(actor.x, actor.z);
    if (index === null || !pure.has(index)) {
      actor.pureStay = 0;
      continue;
    }
    actor.pureStay += 1;
    if (actor.pureStay % TICK_RATE !== 0) continue;
    actor.hp = Math.min(actor.maxHp, actor.hp + actor.maxHp * 0.02);
  }
}

function recoverCells(state: SimState): void {
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (!cell) continue;
    if ((cell.t === "pit" || cell.t === "bridge") && state.tick >= cell.until) {
      state.cells[index] = { t: "ground", fire: null, rubbleUntil: 0 };
    }
    if (cell.t === "mud" && state.tick >= cell.until) {
      state.cells[index] = { t: "ground", fire: null, rubbleUntil: 0 };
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
      by: "shatter",
      tagged: false,
    };
    minion.yaw = Math.atan2(dir.x, dir.z);
    minion.flashUntil = state.tick + MINION_FLASH_TICKS;
  }
}

function pushMinionsFromWalls(state: SimState, push: { di: number; dk: number }, raised: number[]): void {
  const { di, dk } = push;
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
      by: "wall",
      tagged: false,
    };
    minion.yaw = Math.atan2(di, dk);
    minion.flashUntil = state.tick + MINION_FLASH_TICKS;
  }
}

function stepMinions(state: SimState, fx: FxEvent[]): Impact {
  if (state.victory) {
    state.minions = state.minions.filter((minion) => minion.alive && minion.ashUntil > state.tick);
    return IMPACT.none;
  }
  const target = nearestActor(state);
  let impact: Impact = IMPACT.none;
  for (const minion of state.minions) {
    if (!minion.alive) {
      if (state.tick >= minion.respawnAt) reviveMinion(state, minion);
      continue;
    }
    const stunned = minion.stunUntil > state.tick;
    if (stunned) {
      if (minion.slide?.by !== "wall") minion.slide = null;
      minion.telegraph = null;
      if (minion.kind === "rhino") minion.act = { t: "seek" };
    } else if (!minion.slide && !minion.telegraph && state.tick >= minion.nextAttackAt && minion.kind === "grunt") {
      aimMinion(state, minion);
    }
    const slideLeft = minion.slide;
    const wallPush = slideLeft?.by === "wall";
    if (slideLeft && slideLeft.ticks > 0 && (!stunned || wallPush)) {
      const nextX = minion.x + slideLeft.vx;
      const nextZ = minion.z + slideLeft.vz;
      if (slideLeft.by === "shatter" && !slideLeft.tagged && hitsWall(state, nextX, nextZ)) {
        slideLeft.tagged = true;
        slamMinion(state, minion, fx);
        impact = stronger(impact, IMPACT.heavy);
        minion.slide = null;
      } else {
        const moved = slide(minion.x, minion.z, slideLeft.vx, slideLeft.vz, outsideGrid);
        minion.x = moved.x;
        minion.z = moved.z;
        slideLeft.ticks -= 1;
        if (slideLeft.by === "wall" && !slideLeft.tagged && (centerIsPit(state, minion.x, minion.z) || centerBurn(state, minion.x, minion.z))) {
          slideLeft.tagged = true;
          if (funnelMinion(state, minion, fx)) impact = stronger(impact, IMPACT.heavy);
        }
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
      }
    } else if (!stunned && !minion.slide && minion.kind === "rhino") {
      impact = stronger(impact, stepRhino(state, minion, fx));
    } else if (!stunned && !minion.slide && minion.kind === "ooze") {
      stepOoze(state, minion);
    } else if (!stunned && target && !minion.telegraph) {
      const dx = target.x - minion.x;
      const dz = target.z - minion.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const step = Math.min(MINION_SPEED * TICK_DT, dist);
        const scale = step / dist;
        minion.yaw = Math.atan2(dx, dz);
        const tryX = minion.x + dx * scale;
        const tryZ = minion.z + dz * scale;
        const moved = slide(minion.x, minion.z, dx * scale, dz * scale, minionProbe(state));
        const clipped = Math.hypot(moved.x - tryX, moved.z - tryZ) > 1e-6;
        minion.x = moved.x;
        minion.z = moved.z;
        if (clipped) bounceOffObsidian(state, minion, tryX, tryZ);
        if (
          clipped &&
          state.tick >= minion.comboLock &&
          hitsWall(state, tryX, tryZ) &&
          (centerBurn(state, minion.x, minion.z) || pitAhead(state, minion.x, minion.z, dx, dz))
        ) {
          if (funnelMinion(state, minion, fx)) impact = stronger(impact, IMPACT.heavy);
          minion.comboLock = state.tick + FUNNEL_LOCK_TICKS;
        }
      }
    }
    const mark = minion.telegraph;
    if (mark && !mark.struck && state.tick >= mark.strikeAt) {
      minion.flashUntil = state.tick + MINION_FLASH_TICKS;
      if (strike(state, mark, MINION_STRIKE_DAMAGE, false, fx)) impact = stronger(impact, IMPACT.light);
    }
    if (mark?.struck && state.tick >= mark.strikeAt + BOSS_STRIKE_LINGER) minion.telegraph = null;
    if (minion.alive && minion.kind === "ooze") scorchOoze(state, minion);
    if (centerIsPit(state, minion.x, minion.z)) killMinion(state, minion);
  }
  return impact;
}

function stepRhino(state: SimState, minion: Minion, fx: FxEvent[]): Impact {
  const act = minion.act;
  if (act.t === "windup") {
    minion.yaw = Math.atan2(act.dx, act.dz);
    if (state.tick < act.until) return IMPACT.none;
    minion.act = { t: "charge", dx: act.dx, dz: act.dz, left: RHINO_CHARGE, struck: false };
  }
  if (minion.act.t === "charge") return runCharge(state, minion, fx);
  const prey = nearestBody(state, minion.x, minion.z);
  if (!prey) return IMPACT.none;
  const dx = prey.x - minion.x;
  const dz = prey.z - minion.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= RHINO_AGGRO) {
    const dirX = dist > 0.001 ? dx / dist : Math.sin(minion.yaw);
    const dirZ = dist > 0.001 ? dz / dist : Math.cos(minion.yaw);
    minion.act = { t: "windup", dx: dirX, dz: dirZ, until: state.tick + RHINO_WINDUP_TICKS };
    minion.yaw = Math.atan2(dirX, dirZ);
    return IMPACT.none;
  }
  const step = Math.min(MINION_SPEED * TICK_DT, dist);
  const scale = step / dist;
  minion.yaw = Math.atan2(dx, dz);
  const moved = slide(minion.x, minion.z, dx * scale, dz * scale, minionProbe(state));
  minion.x = moved.x;
  minion.z = moved.z;
  return IMPACT.none;
}

function runCharge(state: SimState, minion: Minion, fx: FxEvent[]): Impact {
  const act = minion.act;
  if (act.t !== "charge") return IMPACT.none;
  const step = Math.min(RHINO_SPEED * TICK_DT, act.left);
  const nx = minion.x + act.dx * step;
  const nz = minion.z + act.dz * step;
  minion.yaw = Math.atan2(act.dx, act.dz);
  const hit = blockingContact(state, nx, nz);
  if (hit?.kind === "obsidian") {
    minion.act = { t: "seek" };
    hurtMinion(state, minion, RHINO_OBSIDIAN_DAMAGE);
    if (minion.alive) {
      minion.stunUntil = state.tick + RHINO_OBSIDIAN_STUN_TICKS;
      minion.flashUntil = minion.stunUntil;
    }
    return IMPACT.heavy;
  }
  if (hit?.kind === "wall") {
    breakWalls(state, hit.index, act.dx, act.dz);
    minion.act = { t: "seek" };
    if (minion.alive) {
      minion.stunUntil = state.tick + RHINO_STUN_TICKS;
      minion.flashUntil = minion.stunUntil;
    }
    return IMPACT.heavy;
  }
  if (outsideGrid(nx, nz)) {
    minion.act = { t: "seek" };
    return IMPACT.none;
  }
  minion.x = nx;
  minion.z = nz;
  act.left -= step;
  let impact: Impact = IMPACT.none;
  if (!act.struck) {
    for (const actor of state.actors) {
      if (Math.hypot(actor.x - minion.x, actor.z - minion.z) > PLAYER_RADIUS + 0.45) continue;
      act.struck = true;
      actor.hp = Math.max(0, actor.hp - RHINO_HIT_DAMAGE);
      actor.shove = {
        vx: (act.dx * RHINO_KNOCK) / KNOCK_TICKS,
        vz: (act.dz * RHINO_KNOCK) / KNOCK_TICKS,
        ticks: KNOCK_TICKS,
      };
      fx.push({ x: actor.x, z: actor.z, amount: RHINO_HIT_DAMAGE, heavy: true, cell: null, kind: "strike" });
      impact = IMPACT.heavy;
      break;
    }
  }
  if (act.left <= 0.001) minion.act = { t: "seek" };
  return impact;
}

function breakWalls(state: SimState, index: number, dx: number, dz: number): void {
  const axis = aimAxis(dx, dz, 0);
  let i = index % GRID_SIZE;
  let k = Math.floor(index / GRID_SIZE);
  let broke = 0;
  while (broke < 3 && inGrid(i, k)) {
    if (cellAt(state, i, k)?.t !== "wall") break;
    if (!placeRubble(state, i + k * GRID_SIZE, "stone")) break;
    broke += 1;
    i += axis.di;
    k += axis.dk;
  }
  enforceRubbleCap(state);
}

function blockingContact(state: SimState, x: number, z: number): { index: number; kind: "wall" | "obsidian" } | null {
  const i0 = Math.max(0, Math.floor(x - MINION_RADIUS - GRID_ORIGIN));
  const i1 = Math.min(GRID_SIZE - 1, Math.floor(x + MINION_RADIUS - GRID_ORIGIN));
  const k0 = Math.max(0, Math.floor(z - MINION_RADIUS - GRID_ORIGIN));
  const k1 = Math.min(GRID_SIZE - 1, Math.floor(z + MINION_RADIUS - GRID_ORIGIN));
  let best: { index: number; kind: "wall" | "obsidian"; along: number } | null = null;
  for (let k = k0; k <= k1; k += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const cell = cellAt(state, i, k);
      if ((cell?.t !== "wall" && cell?.t !== "obsidian") || !circleHitsCell(x, z, MINION_RADIUS, i, k)) continue;
      const spot = cellCenter(i + k * GRID_SIZE);
      const along = Math.hypot(spot.x - x, spot.z - z);
      const kind = cell.t;
      if (!best || along < best.along) best = { index: i + k * GRID_SIZE, kind, along };
    }
  }
  return best ? { index: best.index, kind: best.kind } : null;
}

function stepOoze(state: SimState, minion: Minion): void {
  const goal = oozeGoal(state, minion);
  if (goal) {
    const dx = goal.x - minion.x;
    const dz = goal.z - minion.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const step = Math.min(OOZE_SPEED * TICK_DT, dist);
      const scale = step / dist;
      minion.yaw = Math.atan2(dx, dz);
      const moved = slide(minion.x, minion.z, dx * scale, dz * scale, minionProbe(state));
      minion.x = moved.x;
      minion.z = moved.z;
    }
  }
  paintMud(state, minion);
}

function scorchOoze(state: SimState, minion: Minion): void {
  const index = cellIndexAt(minion.x, minion.z);
  const cell = index === null ? undefined : state.cells[index];
  if (cell?.t === "magma" && cell.heat >= MUD_QUENCH) hurtMinion(state, minion, OOZE_MAGMA_DAMAGE);
}

function oozeGoal(state: SimState, minion: Minion): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestDist = Infinity;
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (cell?.t !== "rubble" && cell?.t !== "magma") continue;
    const spot = cellCenter(index);
    const dist = Math.hypot(spot.x - minion.x, spot.z - minion.z);
    if (dist < bestDist) {
      bestDist = dist;
      best = spot;
    }
  }
  if (best) return best;
  const prey = nearestBody(state, minion.x, minion.z);
  return prey ? { x: prey.x, z: prey.z } : null;
}

function paintMud(state: SimState, minion: Minion): void {
  const index = cellIndexAt(minion.x, minion.z);
  if (index === null || pureIndex(state).has(index)) return;
  const cell = state.cells[index];
  if (!cell || cell.t === "mud" || cell.t === "wall" || cell.t === "obsidian" || cell.t === "pit") return;
  if (cell.t === "magma") {
    if (cell.heat < MUD_QUENCH) state.cells[index] = { t: "shell" };
    return;
  }
  if (cell.t === "ground" || cell.t === "rubble" || cell.t === "shell") {
    state.cells[index] = { t: "mud", until: state.tick + MUD_TICKS };
  }
}

function resolveMud(state: SimState): void {
  for (let pass = 0; pass < 16; pass += 1) {
    if (!touchMud(state)) return;
  }
}

function touchMud(state: SimState): boolean {
  const muds: Array<{ index: number; until: number }> = [];
  for (let index = 0; index < state.cells.length; index += 1) {
    const cell = state.cells[index];
    if (cell?.t === "mud") muds.push({ index, until: cell.until });
  }
  let changed = false;
  const burned = new Set<number>();
  for (const mud of muds) {
    const i = mud.index % GRID_SIZE;
    const k = Math.floor(mud.index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      if (!inGrid(i + di, k + dk)) continue;
      const index = i + di + (k + dk) * GRID_SIZE;
      const cell = state.cells[index];
      if (cell?.t === "magma" && cell.heat >= MUD_QUENCH) burned.add(mud.index);
    }
  }
  for (const index of burned) {
    const mud = state.cells[index];
    if (mud?.t !== "mud") continue;
    let heat = MUD_QUENCH;
    let by = "";
    const i = index % GRID_SIZE;
    const k = Math.floor(index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      if (!inGrid(i + di, k + dk)) continue;
      const cell = state.cells[i + di + (k + dk) * GRID_SIZE];
      if (cell?.t === "magma" && cell.heat >= heat) {
        heat = cell.heat;
        by = cell.by;
      }
    }
    state.cells[index] = { t: "magma", heat, bank: 0, born: state.tick, by };
    changed = true;
  }
  for (const mud of muds) {
    if (burned.has(mud.index) || state.cells[mud.index]?.t !== "mud") continue;
    const i = mud.index % GRID_SIZE;
    const k = Math.floor(mud.index / GRID_SIZE);
    for (const [di, dk] of NEIGHBORS) {
      if (!inGrid(i + di, k + dk)) continue;
      const index = i + di + (k + dk) * GRID_SIZE;
      const cell = state.cells[index];
      if (cell?.t === "rubble") {
        state.cells[index] = { t: "mud", until: mud.until };
        changed = true;
      } else if (cell?.t === "magma" && cell.heat < MUD_QUENCH) {
        state.cells[index] = { t: "shell" };
        changed = true;
      }
    }
  }
  return changed;
}

function parryChargers(state: SimState, cells: number[]): void {
  for (const minion of state.minions) {
    if (!minion.alive || minion.kind !== "rhino" || minion.act.t !== "charge") continue;
    if (!hammerHits(minion, cells)) continue;
    const { dx, dz } = minion.act;
    const pushed = slide(minion.x, minion.z, -dx * PARRY_KNOCK, -dz * PARRY_KNOCK, minionProbe(state));
    minion.x = pushed.x;
    minion.z = pushed.z;
    minion.yaw = Math.atan2(-dx, -dz);
    minion.act = { t: "seek" };
    minion.slide = null;
    minion.telegraph = null;
    minion.stunUntil = state.tick + RHINO_STUN_TICKS;
    minion.flashUntil = minion.stunUntil;
  }
}

function hammerHits(minion: Minion, cells: number[]): boolean {
  const act = minion.act;
  if (act.t !== "charge") return false;
  for (const index of cells) {
    const i = index % GRID_SIZE;
    const k = Math.floor(index / GRID_SIZE);
    if (circleHitsCell(minion.x, minion.z, 0.55, i, k)) return true;
    const spot = cellCenter(index);
    const relX = spot.x - minion.x;
    const relZ = spot.z - minion.z;
    const along = relX * act.dx + relZ * act.dz;
    const side = Math.hypot(relX - act.dx * along, relZ - act.dz * along);
    if (along >= -0.8 && along <= PARRY_LEAD && side <= 0.75) return true;
  }
  return false;
}

function nearestBody(state: SimState, x: number, z: number): Actor | null {
  let nearest: Actor | null = null;
  let best = Infinity;
  for (const actor of state.actors) {
    const dist = Math.hypot(actor.x - x, actor.z - z);
    if (dist < best) {
      best = dist;
      nearest = actor;
    }
  }
  return nearest;
}

function aimMinion(state: SimState, minion: Minion): void {
  let prey: Actor | null = null;
  let best = MINION_ATTACK_RANGE;
  for (const actor of state.actors) {
    const dist = Math.hypot(actor.x - minion.x, actor.z - minion.z);
    if (dist > best) continue;
    best = dist;
    prey = actor;
  }
  if (!prey) return;
  minion.telegraph = {
    x: prey.x,
    z: prey.z,
    radius: MINION_STRIKE_RADIUS,
    strikeAt: state.tick + MINION_TELEGRAPH_TICKS,
    struck: false,
  };
  minion.nextAttackAt = state.tick + MINION_ATTACK_PERIOD;
  if (best > 0.001) minion.yaw = Math.atan2(prey.x - minion.x, prey.z - minion.z);
}

/** Marks the telegraph struck and returns whether any actor stood inside it. Actors are not moved. */
function strike(state: SimState, mark: Telegraph, amount: number, heavy: boolean, fx: FxEvent[]): boolean {
  mark.struck = true;
  let hit = false;
  for (const actor of state.actors) {
    if (!circleHits(actor.x, actor.z, mark.x, mark.z, mark.radius)) continue;
    actor.hp = Math.max(0, actor.hp - amount);
    fx.push({ x: actor.x, z: actor.z, amount, heavy, cell: null, kind: "strike" });
    hit = true;
  }
  return hit;
}

function reviveMinion(state: SimState, minion: Minion): void {
  if (!kindAllowed(state, minion.kind) || living(state) >= ENEMY_CAP) {
    minion.respawnAt = state.tick + 1;
    return;
  }
  const spot = edgeSpawn(state, minion.id);
  if (!spot) {
    minion.respawnAt = state.tick + TICK_RATE;
    return;
  }
  minion.x = spot.x;
  minion.z = spot.z;
  minion.yaw = 0;
  minion.alive = true;
  minion.respawnAt = 0;
  minion.slide = null;
  minion.telegraph = null;
  minion.flashUntil = 0;
  minion.hp = hpFor(minion.kind);
  minion.act = { t: "seek" };
  minion.stunUntil = 0;
  minion.comboLock = 0;
  minion.ashUntil = 0;
}

function edgeSpawn(state: SimState, selfId: number): { x: number; z: number } | null {
  const pure = pureIndex(state);
  let best: { x: number; z: number } | null = null;
  let bestScore = -1;
  for (const spot of MINION_SPAWNS) {
    const index = cellIndexAt(spot.x, spot.z);
    if (index === null || pure.has(index)) continue;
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
  if (!minion.alive) return;
  minion.alive = false;
  minion.slide = null;
  minion.telegraph = null;
  minion.respawnAt = state.tick + MINION_RESPAWN_TICKS;
}

function resolveBossPit(state: SimState, fx: FxEvent[]): boolean {
  if (state.victory) return false;
  const boss = state.boss;
  if (!boss.alive || !centerIsPit(state, boss.x, boss.z)) return false;
  if (!hurtBoss(boss, BOSS_PIT_DAMAGE, state.tick)) return false;
  fx.push({ x: boss.x, z: boss.z, amount: BOSS_PIT_DAMAGE, heavy: true, cell: null, kind: "pit" });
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
    if (!cell || !walkable(cell)) continue;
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
  const cell = index === null ? undefined : state.cells[index];
  return cell?.t === "wall" || cell?.t === "obsidian";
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
      (i, k) => blocks(cellAt(state, i, k)),
      null,
    );
}

function stepBoss(state: SimState, fx: FxEvent[]): Impact {
  if (state.victory) return IMPACT.none;
  const boss = state.boss;
  let impact: Impact = IMPACT.none;
  if (!boss.alive) {
    if (state.tick < boss.respawnAt) return impact;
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
    if (strike(state, telegraph, PLAYER_STRIKE_DAMAGE, true, fx)) impact = IMPACT.heavy;
  }
  if (boss.telegraph && boss.telegraph.struck && state.tick >= boss.telegraph.strikeAt + BOSS_STRIKE_LINGER) {
    boss.telegraph = null;
  }
  return impact;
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

function standingBurn(state: SimState): { damage: number; period: number } | null {
  if (!state.boss.alive) return null;
  const index = cellIndexAt(state.boss.x, state.boss.z);
  if (index === null) return null;
  const cell = state.cells[index];
  if (cell?.t === "magma") {
    const damage = Math.max(1, Math.round((FIRE_DAMAGE * 2 * cell.heat) / MAGMA_HEAT));
    return { damage, period: LAVA_DAMAGE_PERIOD };
  }
  if (!openCell(cell) || !cell.fire) return null;
  if (cell.fire.kind === "lava") return { damage: LAVA_DAMAGE, period: LAVA_DAMAGE_PERIOD };
  return { damage: FIRE_DAMAGE, period: FIRE_DAMAGE_PERIOD };
}

function slamMinion(state: SimState, minion: Minion, fx: FxEvent[]): void {
  hurtMinion(state, minion, SLAM_DAMAGE);
  noteCombo(state, fx, "slam", minion.x, minion.z, SLAM_DAMAGE);
  if (!minion.alive) return;
  minion.stunUntil = state.tick + SLAM_STUN_TICKS;
  minion.flashUntil = minion.stunUntil;
}

function funnelMinion(state: SimState, minion: Minion, fx: FxEvent[]): boolean {
  if (!minion.alive) return false;
  hurtMinion(state, minion, FUNNEL_DAMAGE);
  noteCombo(state, fx, "funnel", minion.x, minion.z, FUNNEL_DAMAGE);
  return true;
}

function hurtMinion(state: SimState, minion: Minion, amount: number): void {
  if (!minion.alive) return;
  const doubled = minion.kind === "rhino" && minion.stunUntil > state.tick;
  minion.hp -= doubled ? amount * 2 : amount;
  minion.flashUntil = Math.max(minion.flashUntil, state.tick + MINION_FLASH_TICKS);
  if (minion.hp <= 0) killMinion(state, minion);
}

function hitsWall(state: SimState, x: number, z: number): boolean {
  const i0 = Math.max(0, Math.floor(x - MINION_RADIUS - GRID_ORIGIN));
  const i1 = Math.min(GRID_SIZE - 1, Math.floor(x + MINION_RADIUS - GRID_ORIGIN));
  const k0 = Math.max(0, Math.floor(z - MINION_RADIUS - GRID_ORIGIN));
  const k1 = Math.min(GRID_SIZE - 1, Math.floor(z + MINION_RADIUS - GRID_ORIGIN));
  for (let k = k0; k <= k1; k += 1) {
    for (let i = i0; i <= i1; i += 1) {
      if (cellAt(state, i, k)?.t === "wall" && circleHitsCell(x, z, MINION_RADIUS, i, k)) return true;
    }
  }
  return false;
}

function centerBurn(state: SimState, x: number, z: number): boolean {
  const index = cellIndexAt(x, z);
  if (index === null) return false;
  const cell = state.cells[index];
  if (cell?.t === "magma") return true;
  return openCell(cell) && cell.fire !== null;
}

function pitAhead(state: SimState, x: number, z: number, dx: number, dz: number): boolean {
  const dist = Math.hypot(dx, dz) || 1;
  return centerIsPit(state, x + (dx / dist) * 0.8, z + (dz / dist) * 0.8);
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
      (i, k) => blocks(cellAt(state, i, k)),
      state.boss,
    );
}

function bossProbe(state: SimState): (x: number, z: number) => boolean {
  return (x, z) =>
    destinationBlocked(x, z, BOSS_RADIUS, (i, k) => cellAt(state, i, k)?.t === "pit", (i, k) => blocks(cellAt(state, i, k)), null);
}

function cellAt(state: SimState, i: number, k: number): Cell | undefined {
  if (!inGrid(i, k)) return undefined;
  return state.cells[i + k * GRID_SIZE];
}

function blocks(cell: Cell | undefined): boolean {
  return cell?.t === "wall" || cell?.t === "obsidian";
}

function walkable(cell: Cell): boolean {
  return (
    cell.t === "ground" ||
    cell.t === "bridge" ||
    cell.t === "rubble" ||
    cell.t === "magma" ||
    cell.t === "shell" ||
    cell.t === "mud"
  );
}

function bounceOffObsidian(state: SimState, minion: Minion, x: number, z: number): void {
  const hit = obsidianContact(state, x, z);
  if (!hit) return;
  const origin = cellCenter(hit.index);
  const dx = minion.x - origin.x;
  const dz = minion.z - origin.z;
  const dist = Math.hypot(dx, dz) || 1;
  const reach = BOUNCE_DISTANCE * (hit.thick ? 2 : 1);
  const pushed = slide(minion.x, minion.z, (dx / dist) * reach, (dz / dist) * reach, minionProbe(state));
  minion.x = pushed.x;
  minion.z = pushed.z;
}

function obsidianContact(state: SimState, x: number, z: number): { index: number; thick: boolean } | null {
  const i0 = Math.max(0, Math.floor(x - MINION_RADIUS - GRID_ORIGIN));
  const i1 = Math.min(GRID_SIZE - 1, Math.floor(x + MINION_RADIUS - GRID_ORIGIN));
  const k0 = Math.max(0, Math.floor(z - MINION_RADIUS - GRID_ORIGIN));
  const k1 = Math.min(GRID_SIZE - 1, Math.floor(z + MINION_RADIUS - GRID_ORIGIN));
  for (let k = k0; k <= k1; k += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const cell = cellAt(state, i, k);
      if (cell?.t !== "obsidian" || !circleHitsCell(x, z, MINION_RADIUS, i, k)) continue;
      return { index: i + k * GRID_SIZE, thick: cell.thick };
    }
  }
  return null;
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

function manhattan(a: number, b: number): number {
  const ai = a % GRID_SIZE;
  const ak = Math.floor(a / GRID_SIZE);
  const bi = b % GRID_SIZE;
  const bk = Math.floor(b / GRID_SIZE);
  return Math.abs(ai - bi) + Math.abs(ak - bk);
}
