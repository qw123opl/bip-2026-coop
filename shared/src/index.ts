/** Wire format and movement step shared by the server and the client. */

export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const MOVE_SPEED = 6.5;
export const ARENA_HALF = 8;
export const PLAYER_RADIUS = 0.42;
export const MAX_PLAYERS = 4;
export const SKILL_FLASH_TICKS = 12;

/** Index matches PlayerState.color. Placeholder colors, not final art. */
export const PLAYER_COLORS = [0x3aa0ff, 0xff5a7a, 0xffc14a, 0xb388ff] as const;

export type SkillSlot = 1 | 2 | 3;

export type PlayerState = {
  id: string;
  x: number;
  z: number;
  yaw: number;
  color: number;
  skill: 0 | SkillSlot;
};

export type ClientMessage =
  | { t: "join"; room?: string; resume?: string }
  | { t: "input"; seq: number; x: number; z: number }
  | { t: "skill"; slot: SkillSlot };

export type ServerMessage =
  | {
      t: "welcome";
      id: string;
      /** Secret reconnect credential. Never copied into snapshots. */
      token: string;
      room: string;
      tick: number;
      ack: number;
      players: PlayerState[];
    }
  | {
      t: "snapshot";
      tick: number;
      ack: number;
      players: PlayerState[];
    }
  | { t: "reject"; reason: "full" | "bad_room" };

export function isSkillSlot(value: unknown): value is SkillSlot {
  return value === 1 || value === 2 || value === 3;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * One movement step of `dt` seconds. The server applies this at most once
 * per tick, so extra input commands cannot buy extra simulation time.
 */
export function stepMovement(
  x: number,
  z: number,
  yaw: number,
  moveX: number,
  moveZ: number,
  dt: number = TICK_DT,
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
  if (len > 0.001) {
    x += mx * MOVE_SPEED * dt;
    z += mz * MOVE_SPEED * dt;
    yaw = Math.atan2(mx, mz);
  }
  const limit = ARENA_HALF - PLAYER_RADIUS;
  return {
    x: clamp(x, -limit, limit),
    z: clamp(z, -limit, limit),
    yaw,
  };
}
