import { GRID_SIZE, cellCenter, inGrid } from "./grid";
import { TICK_RATE } from "./move";

export const ENEMY_CAP = 12;
export const MUD_RADIUS = 1.5;
export const PURE_RADIUS = 2;
export const SPAWN_CLEARANCE = 5;
export const ASH_TICKS = 18;
export const PLAYER_MAX_HP = 100;

export type RiftSize = "small" | "large";
export type RiftPhase = "open" | "warning" | "sealed";

export type RiftSpec = { size: RiftSize; i: number; k: number };

export type RiftClock = { spawnTicks: number; mudTicks: number; warnTicks: number };

export const DEFAULT_RIFT_CLOCK: RiftClock = {
  spawnTicks: 6 * TICK_RATE,
  mudTicks: 20 * TICK_RATE,
  warnTicks: TICK_RATE,
};

export const FAST_RIFT_CLOCK: RiftClock = {
  spawnTicks: 2 * TICK_RATE,
  mudTicks: 16 * TICK_RATE,
  warnTicks: TICK_RATE,
};

export const RIFT_LAYOUT: readonly RiftSpec[] = [
  { size: "small", i: 1, k: 15 },
  { size: "small", i: 14, k: 15 },
  { size: "large", i: 1, k: 0 },
];

export const PLAYER_SPAWNS: readonly { x: number; z: number }[] = [
  { x: -1.15, z: 0.35 },
  { x: 1.15, z: 0.35 },
  { x: -1.15, z: -1.45 },
  { x: 1.15, z: -1.45 },
];

export type Rift = {
  id: number;
  size: RiftSize;
  cells: number[];
  phase: RiftPhase;
  nextSpawnAt: number;
  nextMudAt: number;
};

export type RiftView = {
  id: number;
  size: RiftSize;
  cells: number[];
  sealed: boolean;
  warning: boolean;
};

export type Victory = { tick: number; seconds: number };

export function riftClockFromEnv(env: { BIP_RIFT_FAST?: string }): RiftClock | null {
  return env.BIP_RIFT_FAST === "1" ? FAST_RIFT_CLOCK : null;
}

export function riftCells(spec: RiftSpec): number[] {
  const spots = spec.size === "large" ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]];
  const cells: number[] = [];
  for (const [di, dk] of spots) {
    const i = spec.i + di;
    const k = spec.k + dk;
    if (!inGrid(i, k)) continue;
    cells.push(i + k * GRID_SIZE);
  }
  return cells;
}

export function buildRifts(layout: readonly RiftSpec[], clock: RiftClock): Rift[] {
  return layout.map((spec, index) => ({
    id: index + 1,
    size: spec.size,
    cells: riftCells(spec),
    phase: "open" as const,
    nextSpawnAt: clock.spawnTicks,
    nextMudAt: clock.mudTicks,
  }));
}

export function cellDistance(a: number, b: number): number {
  const left = cellCenter(a);
  const right = cellCenter(b);
  return Math.hypot(left.x - right.x, left.z - right.z);
}

export function chebyshev(a: number, b: number): number {
  const ai = a % GRID_SIZE;
  const ak = Math.floor(a / GRID_SIZE);
  const bi = b % GRID_SIZE;
  const bk = Math.floor(b / GRID_SIZE);
  return Math.max(Math.abs(ai - bi), Math.abs(ak - bk));
}

export function touchesRift(cells: readonly number[], cell: number): boolean {
  return cells.some((origin) => chebyshev(origin, cell) <= 1);
}

export function cellsWithin(origins: readonly number[], radius: number): number[] {
  const found: number[] = [];
  const limit = radius + 1e-6;
  for (let index = 0; index < GRID_SIZE * GRID_SIZE; index += 1) {
    for (const origin of origins) {
      if (cellDistance(index, origin) <= limit) {
        found.push(index);
        break;
      }
    }
  }
  return found;
}

export function spawnCandidates(cells: readonly number[]): number[] {
  const found = new Set<number>();
  for (const origin of cells) {
    const i = origin % GRID_SIZE;
    const k = Math.floor(origin / GRID_SIZE);
    for (let di = -1; di <= 1; di += 1) {
      for (let dk = -1; dk <= 1; dk += 1) {
        if (!inGrid(i + di, k + dk)) continue;
        found.add(i + di + (k + dk) * GRID_SIZE);
      }
    }
  }
  return [...found];
}

export function riftView(rift: Rift): RiftView {
  return {
    id: rift.id,
    size: rift.size,
    cells: rift.cells,
    sealed: rift.phase === "sealed",
    warning: rift.phase === "warning",
  };
}

export function secondsAt(tick: number): number {
  return Math.round((tick / TICK_RATE) * 10) / 10;
}
