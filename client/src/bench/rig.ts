import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix3,
  Matrix4,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { TriTier } from "./spec.ts";

type Joint = {
  name: string;
  parent: string | null;
  x: number;
  y: number;
  z: number;
};

type Limb = {
  bone: string;
  height: number;
  r0: number;
  r1: number;
  dir: 1 | -1;
  shape: "cylinder" | "sphere";
  radial?: number;
  stacks?: number;
  oy?: number;
  oz?: number;
};

export type Humanoid = {
  tier: TriTier;
  geometry: BufferGeometry;
  triangleCount: number;
  boneCount: number;
  spawn: (material: Material) => ActorRig;
};

export type ActorRig = {
  mesh: SkinnedMesh;
  pose: (time: number, mode: "walk" | "idle") => void;
  head: Bone;
  foot: Bone;
};

const cache = new Map<TriTier, Humanoid>();

export function buildHumanoid(tier: TriTier): Humanoid {
  const hit = cache.get(tier);
  if (hit) return hit;
  const built = createHumanoid(tier);
  cache.set(tier, built);
  return built;
}

export function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  return geometry.getAttribute("position").count / 3;
}

function createHumanoid(tier: TriTier): Humanoid {
  const joints = skeletonJoints();
  if (joints.length !== 57) throw new Error(`expected 57 bones, got ${joints.length}`);
  const root = new Bone();
  root.name = "root";
  const byName = new Map<string, Bone>([["root", root]]);
  for (const joint of joints) {
    if (joint.name === "root") continue;
    const bone = new Bone();
    bone.name = joint.name;
    bone.position.set(joint.x, joint.y, joint.z);
    const parent = joint.parent ? byName.get(joint.parent) : root;
    if (!parent) throw new Error(`missing parent ${joint.parent}`);
    parent.add(bone);
    byName.set(joint.name, bone);
  }
  applyPose(byName, 0, "walk");
  root.updateWorldMatrix(false, true);
  const order = flatten(root);
  const indexOf = new Map(order.map((bone, index) => [bone.name, index]));
  const geometry = fitGeometry(tier, byName, indexOf);
  const triangles = triangleCount(geometry);
  const band = tier * 0.05;
  if (Math.abs(triangles - tier) > band) {
    throw new Error(`${tier} triangle count ${triangles} is outside 5%`);
  }
  return {
    tier,
    geometry,
    triangleCount: triangles,
    boneCount: order.length,
    spawn(material) {
      return spawnActor(root, geometry, material);
    },
  };
}

function spawnActor(proto: Bone, geometry: BufferGeometry, material: Material): ActorRig {
  const cloned = proto.clone(true);
  if (!(cloned instanceof Bone)) throw new Error("root clone was not a bone");
  const byName = new Map<string, Bone>();
  const bones: Bone[] = [];
  cloned.traverse((obj) => {
    if (!(obj instanceof Bone)) return;
    byName.set(obj.name, obj);
    bones.push(obj);
  });
  const mesh = new SkinnedMesh(geometry, material);
  mesh.add(cloned);
  mesh.bind(new Skeleton(bones));
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  const head = byName.get("head");
  const foot = byName.get("foot.L");
  if (!head || !foot) throw new Error("rig is missing head or foot");
  return {
    mesh,
    head,
    foot,
    pose(time, mode) {
      applyPose(byName, time, mode);
    },
  };
}

function fitGeometry(tier: TriTier, byName: Map<string, Bone>, indexOf: Map<string, number>): BufferGeometry {
  const radials = [8, 12, 16, 20, 24, 28, 32, 36, 40];
  const stacks = [2, 4, 6, 8, 10, 12];
  const ranked = radials
    .flatMap((radial) => stacks.map((stack) => ({ radial, stack, est: estimate(radial, stack) })))
    .filter((item) => item.est < tier)
    .sort((a, b) => b.est - a.est);
  let body: BufferGeometry | null = null;
  let count = 0;
  for (const candidate of ranked) {
    const next = assemble(candidate.radial, candidate.stack, byName, indexOf);
    const tris = triangleCount(next);
    if (tris < tier) {
      body = next;
      count = tris;
      break;
    }
    next.dispose();
  }
  if (!body) throw new Error(`no mesh under ${tier}`);
  const extra = tier - count;
  if (extra <= tier * 0.05) return body;
  const chest = indexOf.get("chest");
  const chestBone = byName.get("chest");
  if (chest === undefined || !chestBone) throw new Error("missing chest");
  const plate = chestPlate(extra, chest, chestBone.matrixWorld);
  const merged = mergeGeometries([body, plate], false);
  body.dispose();
  plate.dispose();
  if (!merged) throw new Error("failed to merge chest plate");
  return merged;
}

function estimate(radial: number, stacks: number): number {
  const cylinder = radial * (stacks + 1) * 2;
  const sphereH = Math.max(6, Math.round(radial * 0.65));
  return 17 * cylinder + radial * sphereH * 2 + 900;
}

function assemble(
  radial: number,
  stacks: number,
  byName: Map<string, Bone>,
  indexOf: Map<string, number>,
): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const limb of mainLimbs()) {
    parts.push(bakeLimb(limb, limb.shape === "sphere" ? radial : radial, limb.shape === "sphere" ? Math.max(6, Math.round(radial * 0.65)) : stacks, byName, indexOf));
  }
  for (const limb of fixedLimbs()) {
    parts.push(bakeLimb(limb, limb.radial ?? 6, limb.stacks ?? 4, byName, indexOf));
  }
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error("failed to merge body");
  return merged;
}

function bakeLimb(
  limb: Limb,
  radial: number,
  stacks: number,
  byName: Map<string, Bone>,
  indexOf: Map<string, number>,
): BufferGeometry {
  const bone = byName.get(limb.bone);
  const boneIndex = indexOf.get(limb.bone);
  if (!bone || boneIndex === undefined) throw new Error(`missing limb bone ${limb.bone}`);
  const geometry =
    limb.shape === "sphere"
      ? new SphereGeometry(limb.r0, Math.max(3, radial), Math.max(2, stacks))
      : new CylinderGeometry(limb.r0, limb.r1, limb.height, Math.max(3, radial), Math.max(1, stacks));
  const lift = limb.shape === "sphere" ? (limb.oy ?? 0) : limb.dir * (limb.height / 2);
  geometry.translate(0, lift, limb.oz ?? 0);
  geometry.applyMatrix4(bone.matrixWorld);
  paintSkin(geometry, boneIndex);
  return geometry;
}

function paintSkin(geometry: BufferGeometry, boneIndex: number): void {
  const count = geometry.getAttribute("position").count;
  const skinIndex = new Uint16BufferAttribute(count * 4, 4);
  const skinWeight = new Float32BufferAttribute(count * 4, 4);
  for (let i = 0; i < count; i += 1) {
    skinIndex.setXYZW(i, boneIndex, 0, 0, 0);
    skinWeight.setXYZW(i, 1, 0, 0, 0);
  }
  geometry.setAttribute("skinIndex", skinIndex);
  geometry.setAttribute("skinWeight", skinWeight);
}

function chestPlate(triangles: number, boneIndex: number, boneWorld: Matrix4): BufferGeometry {
  const quads = Math.ceil(triangles / 2);
  const cols = Math.max(1, Math.ceil(Math.sqrt(quads)));
  const rows = Math.max(1, Math.ceil(quads / cols));
  const vertCols = cols + 1;
  const vertRows = rows + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let y = 0; y < vertRows; y += 1) {
    for (let x = 0; x < vertCols; x += 1) {
      const u = x / cols;
      const v = y / rows;
      positions.push(-0.18 + u * 0.36, v * 0.22, 0.22);
      normals.push(0, 0, 1);
      uvs.push(u, v);
    }
  }
  const indices: number[] = [];
  let left = triangles;
  for (let y = 0; y < rows && left > 0; y += 1) {
    for (let x = 0; x < cols && left > 0; x += 1) {
      const a = y * vertCols + x;
      const b = a + 1;
      const c = a + vertCols;
      const d = c + 1;
      indices.push(a, c, b);
      left -= 1;
      if (left > 0) {
        indices.push(b, c, d);
        left -= 1;
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  const normalMatrix = new Matrix3().getNormalMatrix(boneWorld);
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const point = new Vector3();
  for (let i = 0; i < position.count; i += 1) {
    point.fromBufferAttribute(position, i).applyMatrix4(boneWorld);
    position.setXYZ(i, point.x, point.y, point.z);
    point.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
    normal.setXYZ(i, point.x, point.y, point.z);
  }
  paintSkin(geometry, boneIndex);
  return geometry;
}

function flatten(root: Bone): Bone[] {
  const list: Bone[] = [];
  root.traverse((obj) => {
    if (obj instanceof Bone) list.push(obj);
  });
  return list;
}

function applyPose(byName: Map<string, Bone>, time: number, mode: "walk" | "idle"): void {
  const swing = mode === "walk" ? Math.sin(time * Math.PI * 2) : 0;
  const bob = Math.sin(time * 2.2) * (mode === "walk" ? 0.03 : 0.02);
  rot(byName, "hips", mode === "walk" ? swing * 0.04 : 0, 0, 0);
  rot(byName, "upperLeg.L", swing * 0.7, 0, 0);
  rot(byName, "upperLeg.R", -swing * 0.7, 0, 0);
  rot(byName, "lowerLeg.L", Math.max(0, -swing) * 1, 0, 0);
  rot(byName, "lowerLeg.R", Math.max(0, swing) * 1, 0, 0);
  rot(byName, "upperArm.L", -swing * 0.6, 0, 0.22);
  rot(byName, "upperArm.R", swing * 0.6, 0, -0.22);
  rot(byName, "lowerArm.L", 0.2 + Math.max(0, swing) * 0.45, 0, 0);
  rot(byName, "lowerArm.R", 0.2 + Math.max(0, -swing) * 0.45, 0, 0);
  rot(byName, "chest", bob, 0, 0);
  rot(byName, "head", mode === "walk" ? -swing * 0.06 : Math.sin(time * 0.7) * 0.1, 0, 0);
}

function rot(byName: Map<string, Bone>, name: string, x: number, y: number, z: number): void {
  byName.get(name)?.rotation.set(x, y, z);
}

function skeletonJoints(): Joint[] {
  const joints: Joint[] = [
    { name: "root", parent: null, x: 0, y: 0, z: 0 },
    { name: "hips", parent: "root", x: 0, y: 0.86, z: 0 },
    { name: "spine", parent: "hips", x: 0, y: 0.08, z: 0 },
    { name: "chest", parent: "spine", x: 0, y: 0.12, z: 0 },
    { name: "upperChest", parent: "chest", x: 0, y: 0.12, z: 0 },
    { name: "neck", parent: "upperChest", x: 0, y: 0.1, z: 0 },
    { name: "head", parent: "neck", x: 0, y: 0.08, z: 0 },
    { name: "jaw", parent: "head", x: 0, y: -0.05, z: 0.04 },
    { name: "eye.L", parent: "head", x: -0.05, y: 0.03, z: 0.08 },
    { name: "eye.R", parent: "head", x: 0.05, y: 0.03, z: 0.08 },
    { name: "hair", parent: "head", x: 0, y: 0.12, z: -0.02 },
  ];
  joints.push(...arm("L", -1), ...arm("R", 1), ...leg("L", -1), ...leg("R", 1));
  return joints;
}

function arm(side: "L" | "R", sign: number): Joint[] {
  const clav = `clavicle.${side}`;
  const upper = `upperArm.${side}`;
  const lower = `lowerArm.${side}`;
  const hand = `hand.${side}`;
  const joints: Joint[] = [
    { name: clav, parent: "upperChest", x: sign * 0.18, y: 0.02, z: 0 },
    { name: upper, parent: clav, x: 0, y: 0, z: 0 },
    { name: lower, parent: upper, x: 0, y: -0.28, z: 0 },
    { name: hand, parent: lower, x: 0, y: -0.26, z: 0 },
  ];
  const fingers = ["thumb", "index", "middle", "ring", "pinky"];
  const xs = [-0.03, -0.015, 0, 0.015, 0.03];
  for (let i = 0; i < fingers.length; i += 1) {
    let parent = hand;
    for (let phalanx = 1; phalanx <= 3; phalanx += 1) {
      const name = `${fingers[i]}${phalanx}.${side}`;
      joints.push({
        name,
        parent,
        x: phalanx === 1 ? (xs[i] ?? 0) * sign : 0,
        y: phalanx === 1 ? -0.07 : -0.034,
        z: phalanx === 1 && i === 0 ? 0.02 : 0,
      });
      parent = name;
    }
  }
  return joints;
}

function leg(side: "L" | "R", sign: number): Joint[] {
  const upper = `upperLeg.${side}`;
  const lower = `lowerLeg.${side}`;
  const foot = `foot.${side}`;
  const toe = `toe.${side}`;
  return [
    { name: upper, parent: "hips", x: sign * 0.1, y: -0.02, z: 0 },
    { name: lower, parent: upper, x: 0, y: -0.38, z: 0 },
    { name: foot, parent: lower, x: 0, y: -0.36, z: 0.02 },
    { name: toe, parent: foot, x: 0, y: -0.02, z: 0.08 },
  ];
}

function mainLimbs(): Limb[] {
  const torso: Limb[] = [
    { bone: "hips", height: 0.14, r0: 0.16, r1: 0.15, dir: 1, shape: "cylinder" },
    { bone: "spine", height: 0.12, r0: 0.15, r1: 0.17, dir: 1, shape: "cylinder" },
    { bone: "chest", height: 0.13, r0: 0.18, r1: 0.2, dir: 1, shape: "cylinder" },
    { bone: "upperChest", height: 0.12, r0: 0.2, r1: 0.16, dir: 1, shape: "cylinder" },
    { bone: "neck", height: 0.08, r0: 0.06, r1: 0.07, dir: 1, shape: "cylinder" },
    { bone: "head", height: 0.26, r0: 0.13, r1: 0.13, dir: 1, shape: "sphere", oy: 0.06, oz: 0.02 },
  ];
  const pair = (side: "L" | "R"): Limb[] => [
    { bone: `upperArm.${side}`, height: 0.28, r0: 0.055, r1: 0.048, dir: -1, shape: "cylinder" },
    { bone: `lowerArm.${side}`, height: 0.26, r0: 0.046, r1: 0.04, dir: -1, shape: "cylinder" },
    { bone: `hand.${side}`, height: 0.09, r0: 0.04, r1: 0.03, dir: -1, shape: "cylinder" },
    { bone: `upperLeg.${side}`, height: 0.38, r0: 0.07, r1: 0.06, dir: -1, shape: "cylinder" },
    { bone: `lowerLeg.${side}`, height: 0.36, r0: 0.055, r1: 0.045, dir: -1, shape: "cylinder" },
    { bone: `foot.${side}`, height: 0.06, r0: 0.045, r1: 0.05, dir: -1, shape: "cylinder" },
  ];
  return [...torso, ...pair("L"), ...pair("R")];
}

function fixedLimbs(): Limb[] {
  const limbs: Limb[] = [
    { bone: "eye.L", height: 0.04, r0: 0.018, r1: 0.018, dir: 1, shape: "sphere", radial: 8, stacks: 6 },
    { bone: "eye.R", height: 0.04, r0: 0.018, r1: 0.018, dir: 1, shape: "sphere", radial: 8, stacks: 6 },
    { bone: "hair", height: 0.12, r0: 0.08, r1: 0.08, dir: 1, shape: "sphere", radial: 10, stacks: 7, oy: 0.02 },
  ];
  for (const side of ["L", "R"] as const) {
    for (const finger of ["thumb", "index", "middle", "ring", "pinky"]) {
      for (let phalanx = 1; phalanx <= 3; phalanx += 1) {
        limbs.push({
          bone: `${finger}${phalanx}.${side}`,
          height: 0.032,
          r0: 0.012,
          r1: 0.01,
          dir: -1,
          shape: "cylinder",
          radial: 5,
          stacks: 1,
        });
      }
    }
  }
  return limbs;
}
