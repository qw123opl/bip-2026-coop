import { MeshBasicMaterial, MeshLambertMaterial } from "three";

const lambertCache = new Map<string, MeshLambertMaterial>();
const basicCache = new Map<string, MeshBasicMaterial>();

export const SAND = 0xe4d5c0;
export const SAND_LIT = 0xf6f1e8;
export const WALL = 0xd5c6b0;
export const WALL_LIT = 0xf3eee4;
export const VOID = 0x07080c;
export const RIM = 0xd9cbb6;
export const RIM_FLASH = 0xf4f1ea;
export const RIM_DIM = 0x8f867c;
export const WOOD = 0xc4844a;
export const WOOD_DARK = 0x8a5a32;
export const FIRE = 0xff5a1f;
export const FIRE_CORE = 0xffd27a;
export const LAVA = 0xff3b00;
export const LAVA_CORE = 0xfff6d0;
export const LAVA_POOL = 0x9a3412;
export const YELLOW = 0xffe14a;
export const YELLOW_HOT = 0xfff3a0;
export const INK = 0x1a1408;
export const OCHRE = 0x8c4a2f;
export const SKIN = 0xc6865a;
export const HAIR = 0x241c18;
export const LEATHER = 0x3a2e26;
export const TEAL = 0x3e8f86;
export const TEAL_DEEP = 0x2a6b64;
export const IVORY = 0xf3e6d0;
export const VEST = 0x6b8f4e;
export const SHIRT = 0xf2e6d4;
export const PANTS = 0x3a342c;
export const HAT = 0xc4a574;
export const TIMBER = 0x8b5a2b;
export const CARVE = 0x3a2a1a;
export const STONE = 0x6e9aa8;
export const CRYSTAL = 0x3ec8c0;
export const GOLD = 0xc6a15a;
export const DIRT = 0xcbb892;
export const TILE_ROOF = 0x5c6b73;
export const SKY = 0xb7d4f0;
export const LANTERN = 0xffb15a;
export const BAMBOO = 0x7ea36a;
export const HP_BACK = 0x2c261f;
export const HP_FRONT = 0x7dcea0;

export function lambert(color: number): MeshLambertMaterial {
  const key = String(color);
  const cached = lambertCache.get(key);
  if (cached) return cached;
  const material = new MeshLambertMaterial({ color });
  lambertCache.set(key, material);
  return material;
}

export function basic(color: number, opacity = 1): MeshBasicMaterial {
  const key = `${color}:${opacity}`;
  const cached = basicCache.get(key);
  if (cached) return cached;
  const material = new MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
  });
  basicCache.set(key, material);
  return material;
}
