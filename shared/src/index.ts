import type { Impact } from "./combat";
import type { RiftView } from "./rift";
import type { EnemyKind, FxEvent, FxKind, Role, TileCode } from "./sim";

export type { FxEvent, FxKind, Role, TileCode };
export {
  ARENA_HALF,
  MOVE_SPEED,
  PLAYER_RADIUS,
  TICK_DT,
  TICK_RATE,
  clamp,
  stepMovement,
} from "./move";
export { GRID_ORIGIN, GRID_SIZE, cellCenter } from "./grid";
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
  aimStick,
  castFacing,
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
  MINION_SPEED,
  PIT_RECOVER_TICKS,
  PIT_WARN_TICKS,
  SHATTER_KNOCK_DISTANCE,
  WALL_DAMAGE,
  WALL_PUSH_DISTANCE,
  LAVA_DAMAGE,
  LAVA_DAMAGE_PERIOD,
  LAVA_LIFE,
  WALL_RISE_TICKS,
  HANDOFF_BEFORE_TICKS,
  HANDOFF_AFTER_TICKS,
  MAGMA_HEAT,
  HEAT_LOSS_PER_SEC,
  RUBBLE_CAP,
  RUBBLE_CELLS,
  RAIN_CELLS,
  RAIN_STUN_TICKS,
  ROLE_LABEL,
  SKILL_LABEL,
  SLAM_DAMAGE,
  SLAM_STUN_TICKS,
  FUNNEL_DAMAGE,
  MINION_HP,
  RHINO_HP,
  OOZE_HP,
  RHINO_AGGRO,
  RHINO_WINDUP_TICKS,
  RHINO_SPEED,
  RHINO_CHARGE,
  RHINO_STUN_TICKS,
  RHINO_OBSIDIAN_STUN_TICKS,
  RHINO_OBSIDIAN_DAMAGE,
  RHINO_HIT_DAMAGE,
  RHINO_KNOCK,
  PARRY_KNOCK,
  OOZE_SPEED,
  MUD_TICKS,
  MUD_QUENCH,
  RHINO_CAP,
  OOZE_CAP,
  SPAWN_CYCLE,
  COMBO_LABEL,
  addActor,
  blockedAt,
  createMatch,
  emptyCooldowns,
  encodeTiles,
  isPitTile,
  pureCells,
  removeActor,
  restartMatch,
  riftViews,
  setActorRole,
  simulateTick,
  warnCells,
  type Actor,
  type Boss,
  type Cell,
  type EnemyKind,
  type ComboKind,
  type Cooldowns,
  type Fire,
  type Minion,
  type ScheduledCast,
  type SimState,
  type Telegraph,
  type TickCommand,
  type TickResult,
} from "./sim";
export { chargeMark, encodeGlance, magmaLook, TERRAIN_SHAPE, type TerrainShape } from "./readout";
export {
  ASH_TICKS,
  DEFAULT_RIFT_CLOCK,
  ENEMY_CAP,
  FAST_RIFT_CLOCK,
  MUD_RADIUS,
  PLAYER_MAX_HP,
  PLAYER_SPAWNS,
  PURE_RADIUS,
  RIFT_LAYOUT,
  SPAWN_CLEARANCE,
  cellDistance,
  riftClockFromEnv,
  touchesRift,
  type Rift,
  type RiftClock,
  type RiftSpec,
  type RiftView,
  type Victory,
} from "./rift";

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
  hp: number;
  maxHp: number;
};

export type WindupView = { x: number; z: number; r: number; phase: "windup" | "strike" };

export type BossView = {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  flash: boolean;
  windup: WindupView | null;
};

/** A player cast still in its windup. `id` is the caster. */
export type CastView = { id: string; role: Role; x: number; z: number; cells: number[] };

export type ClientMessage =
  | { t: "join"; room?: string; resume?: string; role?: Role }
  | { t: "input"; seq: number; x: number; z: number }
  | { t: "skill"; slot: SkillSlot; x?: number; z?: number }
  | { t: "role"; role: Role }
  | { t: "restart" };

export type MinionPose = "walk" | "windup" | "charge" | "stun";

export type ChargeLine = { x: number; z: number; yaw: number; len: number; fill: number };

export type MinionView = {
  id: number;
  x: number;
  z: number;
  yaw: number;
  flash: boolean;
  ash: boolean;
  windup: WindupView | null;
  kind: EnemyKind;
  pose: MinionPose;
  line: ChargeLine | null;
};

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
      casts: CastView[];
      fx: FxEvent[];
      impact: Impact;
      combos: number;
      /** Same as impact > 0. Kept for readers that predate impact. */
      shake: boolean;
      rifts: RiftView[];
      pure: number[];
      warn: number[];
      victory: { seconds: number } | null;
      rise: number[];
      heat: number[];
    }
  | {
      t: "snapshot";
      tick: number;
      ack: number;
      players: PlayerState[];
      tiles: TileCode[];
      boss: BossView;
      minions: MinionView[];
      casts: CastView[];
      fx: FxEvent[];
      impact: Impact;
      combos: number;
      /** Same as impact > 0. Kept for readers that predate impact. */
      shake: boolean;
      rifts: RiftView[];
      pure: number[];
      warn: number[];
      victory: { seconds: number } | null;
      rise: number[];
      heat: number[];
    }
  | { t: "reject"; reason: "full" | "bad_room" };

export function isSkillSlot(value: unknown): value is SkillSlot {
  return value === 1 || value === 2 || value === 3;
}
