import {
  BufferGeometry,
  CapsuleGeometry,
  MeshBasicMaterial,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  type Material,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Role } from "@bip/shared";
import {
  CARVE,
  CRYSTAL,
  GOLD,
  HP_BACK,
  HP_FRONT,
  HAIR,
  HAT,
  IVORY,
  LEATHER,
  OCHRE,
  PANTS,
  SHIRT,
  SKIN,
  TEAL,
  TEAL_DEEP,
  TIMBER,
  VEST,
  WOOD_DARK,
  basic,
  lambert,
} from "./palette.ts";

const box = (w: number, h: number, d: number, radius = 0.06) =>
  new RoundedBoxGeometry(w, h, d, 1, Math.min(radius, w / 2, h / 2, d / 2));

const geo = {
  skull: new SphereGeometry(0.15, 8, 6),
  bun: new SphereGeometry(0.08, 10, 8),
  limb: new CapsuleGeometry(0.09, 0.28, 4, 8),
  thickLimb: new CapsuleGeometry(0.11, 0.3, 4, 8),
  slimLimb: new CapsuleGeometry(0.065, 0.26, 3, 8),
  boot: box(0.18, 0.1, 0.26, 0.04),
  tunic: box(0.58, 0.42, 0.32, 0.08),
  belt: box(0.6, 0.07, 0.34, 0.03),
  bracer: new CylinderGeometry(0.1, 0.1, 0.1, 8),
  beard: box(0.14, 0.06, 0.08, 0.02),
  robe: new CylinderGeometry(0.15, 0.26, 0.78, 10),
  panel: box(0.2, 0.36, 0.05, 0.02),
  sash: box(0.38, 0.06, 0.3, 0.02),
  vest: box(0.4, 0.32, 0.22, 0.05),
  shirt: box(0.34, 0.28, 0.2, 0.05),
  pants: box(0.16, 0.32, 0.18, 0.04),
  brim: new CylinderGeometry(0.38, 0.38, 0.045, 16),
  hat: new ConeGeometry(0.34, 0.2, 12),
  blade: box(0.08, 0.035, 0.22, 0.015),
  handle: new CylinderGeometry(0.025, 0.025, 0.16, 6),
  peg: new CylinderGeometry(0.15, 0.17, 0.5, 8),
  pegHead: new CylinderGeometry(0.13, 0.14, 0.22, 8),
  pegArm: new CylinderGeometry(0.045, 0.045, 0.22, 6),
  eye: box(0.045, 0.04, 0.03, 0.01),
  mouth: box(0.08, 0.025, 0.03, 0.008),
  bossBody: box(0.95, 0.62, 1.55, 0.16),
  bossBelly: box(0.7, 0.42, 0.2, 0.08),
  bossLeg: new CylinderGeometry(0.16, 0.2, 0.55, 8),
  bossNeck: new CapsuleGeometry(0.18, 0.28, 4, 8),
  bossHead: box(0.62, 0.42, 0.55, 0.12),
  snout: box(0.28, 0.18, 0.32, 0.06),
  horn: new ConeGeometry(0.1, 0.78, 7),
  crystal: new ConeGeometry(0.12, 0.32, 5),
  mane: new SphereGeometry(0.16, 8, 6),
  tail: new CapsuleGeometry(0.08, 0.45, 3, 6),
  hoof: new CylinderGeometry(0.18, 0.16, 0.1, 8),
};

const mat = {
  skin: lambert(SKIN),
  hair: lambert(HAIR),
  ochre: lambert(OCHRE),
  leather: lambert(LEATHER),
  teal: lambert(TEAL),
  tealDeep: lambert(TEAL_DEEP),
  ivory: lambert(IVORY),
  vest: lambert(VEST),
  shirt: lambert(SHIRT),
  pants: lambert(PANTS),
  hat: lambert(HAT),
  timber: lambert(TIMBER),
  carve: lambert(CARVE),
  stone: lambert(0x6f948c),
  ivoryStone: lambert(IVORY),
  gold: lambert(GOLD),
  crystal: lambert(CRYSTAL),
  woodDark: lambert(WOOD_DARK),
};

function add(
  parent: Group,
  geometry: Mesh["geometry"],
  material: Material,
  x: number,
  y: number,
  z: number,
  rot?: { x?: number; y?: number; z?: number },
): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  if (rot) mesh.rotation.set(rot.x ?? 0, rot.y ?? 0, rot.z ?? 0);
  parent.add(mesh);
  return mesh;
}

function collapse(group: Group): void {
  const buckets = new Map<Mesh["material"], BufferGeometry[]>();
  for (const child of [...group.children]) {
    if (!(child instanceof Mesh)) continue;
    child.updateMatrix();
    const geometry = child.geometry.clone();
    geometry.applyMatrix4(child.matrix);
    const bare = geometry.index ? geometry.toNonIndexed() : geometry;
    const list = buckets.get(child.material) ?? [];
    list.push(bare);
    buckets.set(child.material, list);
    group.remove(child);
  }
  for (const [material, geos] of buckets) {
    const merged = mergeGeometries(geos);
    if (merged) group.add(new Mesh(merged, material));
  }
}

export type Hero = {
  group: Group;
  ring: Mesh;
  setRole: (role: Role) => void;
  setCasting: (casting: boolean) => void;
};

export function createHero(): Hero {
  const group = new Group();
  const ringColor: Record<Role, number> = { builder: VEST, shatter: 0x5f7f8a, ember: 0xff5a1f };
  const ring = new Mesh(new TorusGeometry(0.42, 0.035, 6, 18), basic(ringColor.shatter, 0.9));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.03;
  ring.visible = false;
  const bodies: Record<Role, Group> = {
    shatter: buildShatter(),
    ember: buildEmber(),
    builder: buildBuilder(),
  };
  bodies.ember.visible = false;
  bodies.builder.visible = false;
  group.add(ring, bodies.shatter, bodies.ember, bodies.builder);
  let role: Role = "shatter";
  let casting = false;
  return {
    group,
    ring,
    setRole(next) {
      if (next === role) return;
      role = next;
      bodies.shatter.visible = next === "shatter";
      bodies.ember.visible = next === "ember";
      bodies.builder.visible = next === "builder";
      if (ring.material instanceof MeshBasicMaterial) ring.material.color.setHex(ringColor[next]);
    },
    setCasting(next) {
      if (next === casting) return;
      casting = next;
      const scale = next ? 1.08 : 1;
      group.scale.set(scale, scale, scale);
    },
  };
}

function buildShatter(): Group {
  const group = new Group();
  add(group, geo.boot, mat.leather, -0.16, 0.06, 0.02);
  add(group, geo.boot, mat.leather, 0.16, 0.06, 0.02);
  add(group, geo.thickLimb, mat.skin, -0.15, 0.36, 0);
  add(group, geo.thickLimb, mat.skin, 0.15, 0.36, 0);
  add(group, geo.belt, mat.leather, 0, 0.58, 0);
  add(group, geo.tunic, mat.ochre, 0, 0.84, 0);
  add(group, geo.limb, mat.skin, -0.4, 0.92, 0, { z: 0.25 });
  add(group, geo.limb, mat.skin, 0.4, 0.92, 0, { z: -0.25 });
  add(group, geo.bracer, mat.leather, -0.46, 0.74, 0.04);
  add(group, geo.bracer, mat.leather, 0.46, 0.74, 0.04);
  add(group, geo.skull, mat.skin, 0, 1.22, 0.02);
  add(group, geo.bun, mat.hair, 0, 1.36, -0.02);
  add(group, geo.beard, mat.hair, 0, 1.1, 0.12);
  collapse(group);
  return group;
}

function buildEmber(): Group {
  const group = new Group();
  add(group, geo.boot, mat.tealDeep, -0.1, 0.05, 0.02);
  add(group, geo.boot, mat.tealDeep, 0.1, 0.05, 0.02);
  add(group, geo.robe, mat.teal, 0, 0.5, 0);
  add(group, geo.panel, mat.ivory, 0, 0.62, 0.16);
  add(group, geo.sash, mat.tealDeep, 0, 0.48, 0.02);
  add(group, geo.slimLimb, mat.teal, -0.26, 0.78, 0, { z: 0.35 });
  add(group, geo.slimLimb, mat.teal, 0.26, 0.78, 0, { z: -0.5 });
  add(group, geo.skull, mat.skin, 0, 1.08, 0.02).scale.setScalar(0.86);
  add(group, geo.bun, mat.hair, 0, 1.22, -0.02);
  add(group, geo.bun, mat.hair, 0, 1.3, -0.01).scale.setScalar(0.7);
  collapse(group);
  return group;
}

function buildBuilder(): Group {
  const group = new Group();
  add(group, geo.boot, mat.leather, -0.12, 0.06, 0.02);
  add(group, geo.boot, mat.leather, 0.12, 0.06, 0.02);
  add(group, geo.pants, mat.pants, -0.1, 0.28, 0);
  add(group, geo.pants, mat.pants, 0.1, 0.28, 0);
  add(group, geo.shirt, mat.shirt, 0, 0.58, 0);
  add(group, geo.vest, mat.vest, 0, 0.6, 0.03);
  add(group, geo.slimLimb, mat.shirt, -0.28, 0.66, 0, { z: 0.4 });
  add(group, geo.slimLimb, mat.skin, 0.3, 0.62, 0.08, { z: -0.9 });
  add(group, geo.skull, mat.skin, 0, 0.9, 0.02).scale.setScalar(0.8);
  add(group, geo.brim, mat.hat, 0, 1.02, 0);
  add(group, geo.hat, mat.hat, 0, 1.14, 0);
  add(group, geo.blade, mat.woodDark, 0.34, 0.48, 0.16, { x: -0.4 });
  add(group, geo.handle, mat.timber, 0.3, 0.56, 0.06, { x: 1.2 });
  collapse(group);
  return group;
}

export function createMinion(): Group {
  const group = new Group();
  add(group, geo.peg, mat.timber, 0, 0.36, 0);
  add(group, geo.pegHead, mat.timber, 0, 0.72, 0);
  add(group, geo.pegArm, mat.timber, -0.2, 0.48, 0, { z: Math.PI / 2 });
  add(group, geo.pegArm, mat.timber, 0.2, 0.48, 0, { z: Math.PI / 2 });
  add(group, geo.eye, mat.carve, -0.05, 0.76, 0.12);
  add(group, geo.eye, mat.carve, 0.05, 0.76, 0.12);
  add(group, geo.mouth, mat.carve, 0, 0.68, 0.12);
  collapse(group);
  return group;
}

export function createRhino(): Group {
  const group = new Group();
  const stone = lambert(0x8a8175);
  const horn = lambert(0xe7d7b1);
  add(group, geo.bossLeg, stone, -0.28, 0.28, 0.22);
  add(group, geo.bossLeg, stone, 0.28, 0.28, 0.22);
  add(group, geo.bossLeg, stone, -0.28, 0.28, -0.22);
  add(group, geo.bossLeg, stone, 0.28, 0.28, -0.22);
  add(group, geo.bossBody, stone, 0, 0.62, 0).scale.set(0.72, 0.7, 0.78);
  add(group, geo.bossHead, stone, 0, 0.78, 0.62).scale.set(0.7, 0.7, 0.7);
  add(group, geo.snout, horn, 0, 0.7, 0.92).scale.set(0.8, 0.8, 0.8);
  add(group, geo.horn, horn, -0.12, 1.05, 0.7, { z: 0.5, x: 0.6 });
  add(group, geo.horn, horn, 0.12, 1.05, 0.7, { z: -0.5, x: 0.6 });
  collapse(group);
  return group;
}

export function createOoze(): Group {
  const group = new Group();
  const body = lambert(0x6d7a32);
  const belly = lambert(0xc6b15a);
  add(group, geo.mane, body, 0, 0.28, 0).scale.set(1.7, 0.7, 1.5);
  add(group, geo.mane, belly, 0, 0.34, 0.2).scale.set(0.7, 0.35, 0.6);
  add(group, geo.eye, mat.carve, -0.12, 0.4, 0.28);
  add(group, geo.eye, mat.carve, 0.12, 0.4, 0.28);
  collapse(group);
  return group;
}

export type BossFigure = {
  group: Group;
  body: Group;
  bar: Group;
  front: Mesh;
  setFlash: (flash: boolean) => void;
};

export function createBoss(): BossFigure {
  const group = new Group();
  const body = new Group();
  add(body, geo.bossLeg, mat.stone, -0.42, 0.38, 0.28);
  add(body, geo.bossLeg, mat.stone, 0.42, 0.38, 0.28);
  add(body, geo.bossLeg, mat.stone, -0.42, 0.38, -0.28);
  add(body, geo.bossLeg, mat.stone, 0.42, 0.38, -0.28);
  add(body, geo.hoof, mat.gold, -0.42, 0.1, 0.28);
  add(body, geo.hoof, mat.gold, 0.42, 0.1, 0.28);
  add(body, geo.hoof, mat.gold, -0.42, 0.1, -0.28);
  add(body, geo.hoof, mat.gold, 0.42, 0.1, -0.28);
  add(body, geo.bossBody, mat.stone, 0, 0.85, 0.05);
  add(body, geo.bossBelly, mat.ivoryStone, 0, 0.72, 0.55);
  add(body, geo.bossNeck, mat.stone, 0, 1.2, 0.7);
  add(body, geo.bossHead, mat.stone, 0, 1.55, 0.95);
  add(body, geo.snout, mat.ivoryStone, 0, 1.45, 1.22);
  add(body, geo.horn, mat.ivoryStone, -0.18, 1.95, 0.85, { z: 0.4, x: -0.2 });
  add(body, geo.horn, mat.ivoryStone, 0.18, 1.95, 0.85, { z: -0.4, x: -0.2 });
  add(body, geo.crystal, mat.crystal, 0, 1.95, 0.9);
  add(body, geo.mane, mat.stone, 0, 1.5, 0.15);
  add(body, geo.mane, mat.ivoryStone, 0, 1.28, -0.05).scale.setScalar(0.8);
  add(body, geo.tail, mat.stone, 0, 1.05, -0.7, { x: -0.8 });
  add(body, geo.mane, mat.gold, 0, 0.95, 0.46).scale.setScalar(0.35);
  collapse(body);
  group.add(body);

  const bar = new Group();
  const back = new Mesh(new RoundedBoxGeometry(1.7, 0.16, 0.04, 2, 0.04), basic(HP_BACK));
  const front = new Mesh(new RoundedBoxGeometry(1.7, 0.16, 0.05, 2, 0.04), basic(HP_FRONT));
  back.position.z = -0.01;
  bar.add(back, front);
  bar.position.y = 2.55;
  group.add(bar);
  let flash = false;
  return {
    group,
    body,
    bar,
    front,
    setFlash(next) {
      if (next === flash) return;
      flash = next;
      mat.crystal.emissive.setHex(next ? 0xfff3c4 : 0x000000);
      mat.crystal.emissiveIntensity = next ? 0.7 : 0;
    },
  };
}
