import { RHINO_CHARGE, RHINO_WINDUP_TICKS, WALL_RISE_TICKS, type Cell, type Minion } from "./sim";

/** Height, width, lump count, and lip. Two states that share all four read as the same shape. */
export type TerrainShape = { height: number; span: number; lumps: number; lip: number };

export const TERRAIN_SHAPE = {
  ground: { height: 0.06, span: 0.94, lumps: 0, lip: 0 },
  wall: { height: 1.02, span: 0.76, lumps: 0, lip: 0 },
  rubble: { height: 0.34, span: 0.42, lumps: 3, lip: 0 },
  shell: { height: 0.1, span: 0.9, lumps: 0, lip: 0.22 },
  obsidian: { height: 1.4, span: 0.62, lumps: 0, lip: 0 },
  obsidianThick: { height: 1.78, span: 0.96, lumps: 0, lip: 0.18 },
  obsidianRubble: { height: 0.58, span: 0.36, lumps: 1, lip: 0 },
  mud: { height: 0.22, span: 0.8, lumps: 4, lip: 0 },
  pure: { height: 0.06, span: 0.94, lumps: 4, lip: 0.46 },
  riftSmall: { height: 0.08, span: 0.22, lumps: 1, lip: 0 },
  riftLarge: { height: 0.16, span: 0.78, lumps: 2, lip: 0 },
  riftSealed: { height: 0.46, span: 0.4, lumps: 0, lip: 0 },
} as const satisfies Record<string, TerrainShape>;

export function encodeGlance(cells: readonly Cell[], tick: number): { rise: number[]; heat: number[] } {
  const rise: number[] = [];
  const heat: number[] = [];
  for (const cell of cells) {
    if (cell.t === "wall") {
      const start = cell.readyAt - WALL_RISE_TICKS;
      const t = WALL_RISE_TICKS <= 0 ? 1 : (tick - start) / WALL_RISE_TICKS;
      rise.push(Math.max(0, Math.min(1, t)));
    } else rise.push(1);
    heat.push(cell.t === "magma" ? cell.heat : 0);
  }
  return { rise, heat };
}

/** Hot magma is a tall pale plume. Cool magma is a short dark pool. */
export function magmaLook(heat: number): { color: number; plume: number } {
  const u = Math.max(0, Math.min(1, heat / 100));
  return { color: mixHex(0x3a0806, 0xfff6d0, u), plume: 0.1 + u * u * 0.92 };
}

/**
 * Length of the painted charge line in the same units the rhino moves.
 * Windup shows the full charge. Charge shows the distance still left.
 * `fill` is 0 at the start of the windup and 1 when the rhino releases.
 */
export function chargeMark(
  minion: Minion,
  tick: number,
): { x: number; z: number; yaw: number; len: number; fill: number } | null {
  if (minion.kind !== "rhino") return null;
  const act = minion.act;
  if (act.t !== "windup" && act.t !== "charge") return null;
  const len = act.t === "charge" ? act.left : RHINO_CHARGE;
  let fill = 1;
  if (act.t === "windup") {
    const start = act.until - RHINO_WINDUP_TICKS;
    const span = Math.max(1, RHINO_WINDUP_TICKS);
    fill = Math.max(0, Math.min(1, (tick - start) / span));
  }
  return { x: minion.x, z: minion.z, yaw: Math.atan2(act.dx, act.dz), len, fill };
}

function mixHex(from: number, to: number, amount: number): number {
  const ar = (from >> 16) & 255;
  const ag = (from >> 8) & 255;
  const ab = from & 255;
  const br = (to >> 16) & 255;
  const bg = (to >> 8) & 255;
  const bb = to & 255;
  const r = Math.round(ar + (br - ar) * amount);
  const g = Math.round(ag + (bg - ag) * amount);
  const b = Math.round(ab + (bb - ab) * amount);
  return (r << 16) | (g << 8) | b;
}
