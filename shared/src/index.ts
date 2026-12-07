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
export { GRID_ORIGIN, GRID_SIZE } from "./grid";
export {
  AIM_CANCEL,
  AIM_RANGE,
  CAST_WINDUP_TICKS,
  HITSTOP_MS,
  IMPACT,
  MINION_ATTACK_PERIOD,
  MINION_ATTACK_RANGE,
  MINION_FLASH_TICKS,
  MINION_STRIKE_DAMAGE,
  MINION_STRIKE_RADIUS,
  MINION_TELEGRAPH_TICKS,
  PARTICLE_CAP,
  SHAKE,
  circleHits,
  clampAim,
  planCast,
  type AimPoint,
  type CastPlan,
  type Impact,
} from "./combat";
export {
  BOSS_HP,
  BOSS_RADIUS,
  BOSS_RESPAWN,
  BOSS_ATTACK_PERIOD,
  BOSS_SPAWN_X,
  BOSS_SPAWN_Z,
  BOSS_SPEED,
  BOSS_STRIKE_RADIUS,
  BOSS_WINDUP,
  PLAYER_STRIKE_DAMAGE,
  FIRE_DAMAGE,
  FIRE_LIFE,
  SHATTER_DAMAGE,
  SKILL_COOLDOWN,
  BOSS_PIT_DAMAGE,
  KNOCK_TICKS,
  MINION_COUNT,
  MINION_RESPAWN_TICKS,
  PIT_RECOVER_TICKS,
  PIT_WARN_TICKS,
  SHATTER_KNOCK_DISTANCE,
  WALL_DAMAGE,
  WALL_PUSH_DISTANCE,
  addActor,
  blockedAt,
  createMatch,
  emptyCooldowns,
  encodeTiles,
  removeActor,
  setActorRole,
  simulateTick,
  type Actor,
  type Boss,
  type Cell,
  type Cooldowns,
  type Fire,
  type Minion,
  type ScheduledCast,
  type SimState,
  type Telegraph,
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
  | { t: "skill"; slot: SkillSlot }
  | { t: "role"; role: Role };

export type MinionView = { id: number; x: number; z: number; yaw: number };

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
      minions: MinionView[];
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
      minions: MinionView[];
      fx: FxEvent[];
      shake: boolean;
    }
  | { t: "reject"; reason: "full" | "bad_room" };

export function isSkillSlot(value: unknown): value is SkillSlot {
  return value === 1 || value === 2 || value === 3;
}
