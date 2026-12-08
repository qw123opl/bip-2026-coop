import {
  GRID_ORIGIN,
  GRID_SIZE,
  type MinionView,
  type RiftView,
  type Role,
  type TileCode,
} from "@bip/shared";
import type { RenderFrame } from "./net.ts";

export type PoseShot = { frame: RenderFrame; preview: number[]; silhouette: boolean };

/** One in-game phone frame for the readability board. `id` selects the cell. */
export function poseFrame(id: string, now: number): PoseShot {
  void now;
  const tiles = emptyTiles();
  const rise = tiles.map(() => 1);
  const heat = tiles.map(() => 0);
  const preview: number[] = [];
  let role: Role = "builder";
  let skill: 0 | 1 = 0;
  let yaw = 0;
  const minions: MinionView[] = [];
  const rifts: RiftView[] = [];
  const pure: number[] = [];
  const fx: RenderFrame["fx"] = [];
  const spot = cellAt(0.5, 1.6);
  const side = cellAt(1.5, 1.6);
  const other = cellAt(-0.5, 1.6);

  if (id === "sil-shatter") role = "shatter";
  if (id === "sil-ember") role = "ember";
  if (id.startsWith("aim-") || id.startsWith("cast-")) {
    role = id.endsWith("shatter") ? "shatter" : id.endsWith("ember") ? "ember" : "builder";
    if (id.startsWith("aim-")) {
      preview.push(spot, ...(role === "builder" ? [side, other] : role === "shatter" ? [cellAt(0.5, 2.6)] : []));
    }
    if (id.startsWith("cast-")) skill = 1;
  }
  if (id === "wall") {
    tiles[spot] = 2;
    rise[spot] = 0.85;
  }
  if (id === "quench") {
    tiles[spot] = 16;
    heat[spot] = 55;
  }
  if (id === "rubble") {
    for (const index of [spot, cellAt(0.5, 2.6), cellAt(0.5, 3.6)]) tiles[index] = 12;
    role = "shatter";
  }
  if (id === "miss") {
    tiles[cellAt(0.5, 0.55)] = 12;
    role = "shatter";
  }
  if (id === "ignite") {
    tiles[spot] = 12;
    heat[spot] = 80;
    role = "ember";
    skill = 1;
  }
  if (id === "magma-hot" || id === "magma") {
    tiles[spot] = 14;
    heat[spot] = 100;
  }
  if (id === "magma-cool") {
    tiles[spot] = 14;
    heat[spot] = 18;
  }
  if (id === "handoff") {
    tiles[spot] = 17;
    fx.push({ x: 0.5, z: 1.6, amount: 0, heavy: true, cell: spot, kind: "handoff" });
  }
  if (id === "shell") tiles[spot] = 15;
  if (id === "obsidian") tiles[spot] = 16;
  if (id === "obsidian-rubble") tiles[spot] = 13;
  if (id === "mud") tiles[spot] = 18;
  if (id === "mud-trail") {
    for (const z of [0.7, 1.6, 2.6, 3.6]) tiles[cellAt(0.5, z)] = 18;
  }
  if (id === "pure") pure.push(spot);
  if (id === "rift-small" || id === "rift-warn") {
    rifts.push({ id: 1, size: "small", cells: [spot], sealed: false, warning: id === "rift-warn" });
  }
  if (id === "rift-large") rifts.push({ id: 2, size: "large", cells: [spot, side], sealed: false, warning: false });
  if (id === "rift-sealed") rifts.push({ id: 3, size: "small", cells: [spot], sealed: true, warning: false });
  if (id === "grunt") minions.push(foe(1, "grunt", "walk", 0.15, 0.7, 0));
  if (id === "rhino") minions.push(foe(1, "rhino", "walk", 0.15, 0.7, 0));
  if (id === "ooze") minions.push(foe(1, "ooze", "walk", 0.15, 0.7, 0));
  if (id === "windup") minions.push(foe(1, "rhino", "windup", 0.1, 0.65, 0, { len: 6, fill: 0.45 }));
  if (id === "stun") minions.push(foe(1, "rhino", "stun", 0.15, 0.7, Math.PI));
  if (id === "parry") {
    role = "builder";
    skill = 1;
    minions.push(foe(1, "rhino", "stun", 0.2, 1.9, Math.PI));
  }
  if (id === "hurt") minions.push(foe(1, "grunt", "walk", 0.15, 0.7, 0, undefined, true));
  if (id === "ash") minions.push(foe(1, "grunt", "walk", 0.15, 0.7, 0, undefined, false, true));

  const frame: RenderFrame = {
    players: [
      {
        id: "pose",
        x: 0,
        z: -0.35,
        yaw,
        color: 0,
        role,
        skill,
        local: true,
      },
    ],
    tiles,
    boss: null,
    minions,
    casts: skill
      ? [
          {
            id: "pose",
            role,
            x: id === "parry" ? 0.15 : 0.5,
            z: id === "parry" ? 1.9 : 1.6,
            cells: id.startsWith("cast-") || id === "parry" ? [] : preview.length > 0 ? preview : [spot],
          },
        ]
      : [],
    fx,
    impact: 0,
    combos: 0,
    rifts,
    pure,
    warn: [],
    victory: null,
    rise,
    heat,
    self: { role, cd: 0 },
  };
  return { frame, preview, silhouette: id.startsWith("sil-") };
}

function emptyTiles(): TileCode[] {
  return Array.from({ length: GRID_SIZE * GRID_SIZE }, () => 0);
}

function cellAt(x: number, z: number): number {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  return i + k * GRID_SIZE;
}

function foe(
  id: number,
  kind: MinionView["kind"],
  pose: MinionView["pose"],
  x: number,
  z: number,
  yaw: number,
  line?: { len: number; fill: number },
  flash = false,
  ash = false,
): MinionView {
  return {
    id,
    x,
    z,
    yaw,
    flash,
    ash,
    windup: null,
    kind,
    pose,
    line: line ? { x, z, yaw, len: line.len, fill: line.fill } : null,
  };
}
