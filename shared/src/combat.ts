import { GRID_ORIGIN, GRID_SIZE, inGrid } from "./grid";
import type { Role } from "./sim";

export const CAST_WINDUP_TICKS = 6;
export const AIM_RANGE = 3.25;
export const AIM_CANCEL = 0.22;
export const MINION_TELEGRAPH_TICKS = 16;
export const MINION_ATTACK_RANGE = 1.6;
export const MINION_STRIKE_RADIUS = 1.15;
export const MINION_STRIKE_DAMAGE = 9;
export const MINION_ATTACK_PERIOD = 50;
export const MINION_FLASH_TICKS = 6;
export const HITSTOP_MS = { light: 60, heavy: 85, handoff: 80 } as const;
export const SHAKE = { light: 0.05, heavy: 0.12, pit: 0.2, reducedScale: 0.2 } as const;
export const PARTICLE_CAP = 36;

const BRIDGE_REACH = 3;
const SHATTER_REACH = 2;

export const IMPACT = { none: 0, light: 1, heavy: 2, pit: 3 } as const;
export type Impact = (typeof IMPACT)[keyof typeof IMPACT];

export type AimPoint = { x: number; z: number };
export type CastPlan = { aimX: number; aimZ: number; cells: number[] };
export type GridStep = { di: number; dk: number };

export function clampAim(fromX: number, fromZ: number, aimX: number, aimZ: number, range: number): AimPoint {
  const dx = aimX - fromX;
  const dz = aimZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist <= 0.05) return { x: fromX, z: fromZ };
  if (dist <= range) return { x: aimX, z: aimZ };
  const scale = range / dist;
  return { x: fromX + dx * scale, z: fromZ + dz * scale };
}

export function circleHits(x: number, z: number, cx: number, cz: number, radius: number): boolean {
  return Math.hypot(x - cx, z - cz) <= radius;
}

export type StickRoom = { left: number; right: number; up: number; down: number };

/** Stick vector of length at most 1. The screen edge in the drag direction is full deflection when it is closer than `desired` pixels. */
export function aimStick(dx: number, dy: number, room: StickRoom, desired: number): { x: number; z: number } {
  const roomX = Math.max(1, dx >= 0 ? room.right : room.left);
  const roomY = Math.max(1, dy >= 0 ? room.down : room.up);
  const reachX = Math.min(Math.max(1, desired), roomX);
  const reachY = Math.min(Math.max(1, desired), roomY);
  let x = dx / reachX;
  let z = dy / reachY;
  const mag = Math.hypot(x, z);
  if (mag > 1) {
    x /= mag;
    z /= mag;
  }
  return { x, z };
}

export function stronger(a: Impact, b: Impact): Impact {
  return a > b ? a : b;
}

/**
 * Where the body should look while a cast plays.
 * An unaimed tap stores the caster's own position, so the aim point is not a target.
 * The cells already step out along yaw. Face those. Keep yaw only when nothing is ahead.
 */
export function castFacing(
  x: number,
  z: number,
  yaw: number,
  aimX: number,
  aimZ: number,
  cellX: number | null,
  cellZ: number | null,
): number {
  if (cellX !== null && cellZ !== null) {
    const dx = cellX - x;
    const dz = cellZ - z;
    if (dx !== 0 || dz !== 0) return Math.atan2(dx, dz);
  }
  const dx = aimX - x;
  const dz = aimZ - z;
  if (dx !== 0 || dz !== 0) return Math.atan2(dx, dz);
  return yaw;
}

/** The cardinal step along the larger component of (dx, dz), or along yaw when the vector is zero. */
export function aimAxis(dx: number, dz: number, yaw: number): GridStep {
  const still = dx === 0 && dz === 0;
  const x = still ? Math.sin(yaw) : dx;
  const z = still ? Math.cos(yaw) : dz;
  if (Math.abs(z) >= Math.abs(x)) return { di: 0, dk: z >= 0 ? 1 : -1 };
  return { di: x >= 0 ? 1 : -1, dk: 0 };
}

/**
 * Cells a cast will touch. With no aim this is the old facing cast: the cell one step
 * ahead along yaw. The target is never the caster's own cell, so a short aim steps out
 * one cell along the aim axis instead of opening a pit underfoot.
 */
export function planCast(
  role: Role,
  x: number,
  z: number,
  yaw: number,
  aim: AimPoint | null,
  isPit: (index: number) => boolean,
): CastPlan {
  const point = aim ? clampAim(x, z, aim.x, aim.z, AIM_RANGE) : { x, z };
  const axis = aimAxis(point.x - x, point.z - z, yaw);
  let i = Math.floor(point.x - GRID_ORIGIN);
  let k = Math.floor(point.z - GRID_ORIGIN);
  if (i === Math.floor(x - GRID_ORIGIN) && k === Math.floor(z - GRID_ORIGIN)) {
    i += axis.di;
    k += axis.dk;
  }
  return { aimX: point.x, aimZ: point.z, cells: pickCells(role, i, k, axis, isPit) };
}

function pickCells(role: Role, i: number, k: number, axis: GridStep, isPit: (index: number) => boolean): number[] {
  if (!inGrid(i, k)) return [];
  const target = i + k * GRID_SIZE;
  if (role === "ember") return [target];
  if (role === "shatter") return line(i, k, axis, SHATTER_REACH, () => true);
  if (isPit(target)) return line(i, k, axis, BRIDGE_REACH, isPit);
  const cells = [target];
  for (const side of [-1, 1]) {
    const si = i - axis.dk * side;
    const sk = k + axis.di * side;
    if (inGrid(si, sk)) cells.push(si + sk * GRID_SIZE);
  }
  return cells;
}

function line(i: number, k: number, axis: GridStep, reach: number, keep: (index: number) => boolean): number[] {
  const cells: number[] = [];
  for (let step = 0; step < reach; step += 1) {
    const ni = i + axis.di * step;
    const nk = k + axis.dk * step;
    if (!inGrid(ni, nk)) break;
    const index = ni + nk * GRID_SIZE;
    if (!keep(index)) break;
    cells.push(index);
  }
  return cells;
}
