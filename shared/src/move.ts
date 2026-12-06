export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const MOVE_SPEED = 6.5;
export const ARENA_HALF = 8;
export const PLAYER_RADIUS = 0.42;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * One movement step of `dt` seconds. The server applies this at most once
 * per tick, so extra input commands cannot buy extra simulation time.
 * When `probe` returns true the destination is blocked. The step tries the
 * full move, then x only, then z only. Yaw still follows the stick.
 */
export function stepMovement(
  x: number,
  z: number,
  yaw: number,
  moveX: number,
  moveZ: number,
  dt: number = TICK_DT,
  probe?: (x: number, z: number) => boolean,
): { x: number; z: number; yaw: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yaw)) {
    return { x: 0, z: 0, yaw: 0 };
  }
  let mx = Number.isFinite(moveX) ? clamp(moveX, -1, 1) : 0;
  let mz = Number.isFinite(moveZ) ? clamp(moveZ, -1, 1) : 0;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  let nx = x;
  let nz = z;
  if (len > 0.001) {
    nx += mx * MOVE_SPEED * dt;
    nz += mz * MOVE_SPEED * dt;
    yaw = Math.atan2(mx, mz);
  }
  const limit = ARENA_HALF - PLAYER_RADIUS;
  const place = (px: number, pz: number) => ({
    x: clamp(px, -limit, limit),
    z: clamp(pz, -limit, limit),
  });
  if (!probe) {
    const clamped = place(nx, nz);
    return { x: clamped.x, z: clamped.z, yaw };
  }
  const full = place(nx, nz);
  if (!probe(full.x, full.z)) return { x: full.x, z: full.z, yaw };
  const alongX = place(nx, z);
  if (!probe(alongX.x, alongX.z)) return { x: alongX.x, z: alongX.z, yaw };
  const alongZ = place(x, nz);
  if (!probe(alongZ.x, alongZ.z)) return { x: alongZ.x, z: alongZ.z, yaw };
  const stay = place(x, z);
  return { x: stay.x, z: stay.z, yaw };
}
