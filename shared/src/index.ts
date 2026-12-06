/** Wire format shared by the server and the client. Movement and the match sim live beside this file. */

import type { FxEvent, Role, TileCode } from "./sim";

export type { FxEvent, Role, TileCode };
export {
  ARENA_HALF,
  MOVE_SPEED,
  PLAYER_RADIUS,
  TICK_DT,
  TICK_RATE,
  clamp,
  stepMovement,
} from "./move";
export {
  BOSS_HP,
  BOSS_RADIUS,
  BOSS_RESPAWN,
  BOSS_SPAWN_X,
  BOSS_SPAWN_Z,
  BOSS_SPEED,
  BOSS_STRIKE_RADIUS,
  FIRE_DAMAGE,
  FIRE_LIFE,
  GRID_ORIGIN,
  GRID_SIZE,
  SHATTER_DAMAGE,
  SKILL_COOLDOWN,
  WALL_DAMAGE,
  addActor,
  blockedAt,
  createMatch,
  encodeTiles,
  removeActor,
  simulateTick,
  type Actor,
  type Boss,
  type Cell,
  type Fire,
  type SimState,
  type TickCommand,
  type TickResult,
} from "./sim";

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
  role: Role;
  cd: number;
};

export type BossView = {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  flash: boolean;
  windup: null | { x: number; z: number; r: number; phase: "windup" | "strike" };
};

export type ClientMessage =
  | { t: "join"; room?: string; resume?: string; role?: Role }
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
      tiles: TileCode[];
      boss: BossView;
      fx: FxEvent[];
      shake: boolean;
    }
  | {
      t: "snapshot";
      tick: number;
      ack: number;
      players: PlayerState[];
      tiles: TileCode[];
      boss: BossView;
      fx: FxEvent[];
      shake: boolean;
    }
  | { t: "reject"; reason: "full" | "bad_room" };

export function isSkillSlot(value: unknown): value is SkillSlot {
  return value === 1 || value === 2 || value === 3;
}
