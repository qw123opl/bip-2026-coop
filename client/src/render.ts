import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  COMBO_LABEL,
  ENEMY_CAP,
  GRID_ORIGIN,
  GRID_SIZE,
  HITSTOP_MS,
  MAX_PLAYERS,
  MINION_SPEED,
  SHAKE,
  TICK_DT,
  type AimPoint,
  type CastView,
  type FxKind,
  type Impact,
  type Role,
  type WindupView,
} from "@bip/shared";
import type { RenderFrame } from "./net.ts";
import { createParticles, type Burst } from "./particles.ts";
import {
  FIRE,
  FIRE_CORE,
  LAVA,
  LAVA_CORE,
  LAVA_POOL,
  INK,
  IVORY,
  OCHRE,
  RIM_FLASH,
  SKY,
  VOID,
  VEST,
  WALL,
  WALL_LIT,
  WOOD,
  YELLOW,
  YELLOW_HOT,
  basic,
  lambert,
} from "./palette.ts";
import { createBoss, createHero, createMinion, createOoze, createRhino, type Hero } from "./figures.ts";
import { buildScenery } from "./scenery.ts";

const PITCH = (50 * Math.PI) / 180;
const CELL_COUNT = GRID_SIZE * GRID_SIZE;
const FLOOR_Y = 0.19;
const MARK_Y = 0.15;
const SHAKE_MS = 150;
const SHAKE_AMPLITUDE: Record<Impact, number> = { 0: 0, 1: SHAKE.light, 2: SHAKE.heavy, 3: SHAKE.pit };
const BURSTS: Record<FxKind, Burst> = {
  shatter: "debris",
  ember: "spark",
  builder: "dust",
  strike: "flash",
  pit: "flash",
  slam: "flash",
  lava: "spark",
  funnel: "debris",
  handoff: "ink",
  soft: "dust",
  seal: "ink",
  mud: "debris",
  ash: "dust",
  victory: "ink",
};
const CAST_TINT: Record<Role, number> = { shatter: OCHRE, ember: FIRE, builder: VEST };
/** A knocked minion moves several walk steps per tick. Two snapshots in one frame stay under this. */
const DUST_JUMP = MINION_SPEED * TICK_DT * 3;

type Avatar = {
  hero: Hero;
  used: boolean;
};

export function createWorld(canvas: HTMLCanvasElement): {
  frame: (dt: number, view: RenderFrame, preview: readonly number[]) => void;
  groundAt: (clientX: number, clientY: number) => AimPoint | null;
  setReducedShake: (reduced: boolean) => void;
  dispose: () => void;
} {
  const scene = new Scene();
  scene.background = new Color(SKY);

  const camera = new PerspectiveCamera(38, 1, 0.1, 200);
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
    failIfMajorPerformanceCaveat: false,
  });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(SKY, 1);
  renderer.shadowMap.enabled = false;

  const hemi = new HemisphereLight(0xd7e8ff, 0xc4b49a, 0.72);
  const sun = new DirectionalLight(0xfff4e0, 1.2);
  sun.position.set(8, 18, 10);
  scene.add(hemi, sun);

  buildScenery(scene);
  const terrain = createTerrain(scene);
  const veil = createVeil(scene);
  const marks = createCellMarks(scene);
  const boss = createBoss();
  boss.group.visible = false;
  scene.add(boss.group);
  const particles = createParticles(scene);
  const minions = createMinions(scene, particles.puff);
  const telegraph = createTelegraph(scene);
  const minionDiscs = Array.from({ length: ENEMY_CAP }, () => createTelegraph(scene));
  const avatars = createAvatars(scene);
  const floaters = createFloaters();
  const flashes = new Map<number, number>();

  const desired = new Vector3();
  const look = new Vector3();
  const base = new Vector3();
  const ray = new Raycaster();
  const floor = new Plane(new Vector3(0, 1, 0), -FLOOR_Y);
  const pointer = new Vector2();
  const hit = new Vector3();
  let followId: string | null = null;
  let hasFramed = false;
  let shakeUntil = 0;
  let shakeAmp = 0;
  let reducedShake = false;
  let stopUntil = 0;
  let stopMs = 0;
  let heldPose = false;
  let viewW = 0;
  let viewH = 0;
  const abort = new AbortController();

  resize();
  window.addEventListener("resize", resize, { signal: abort.signal });
  window.visualViewport?.addEventListener("resize", resize, { signal: abort.signal });

  return {
    frame(dt, view, preview) {
      const now = performance.now();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width !== viewW || height !== viewH) {
        viewW = width;
        viewH = height;
        resize();
      }
      const stop = noteFx(view, flashes, floaters, particles.burst, now);
      if (stop > 0 && (now >= stopUntil || stop > stopMs)) {
        stopUntil = now + stop;
        stopMs = stop;
      }
      const visualDt = now < stopUntil ? 0 : dt;
      if (view.impact > 0) {
        const amp = SHAKE_AMPLITUDE[view.impact] * (reducedShake ? SHAKE.reducedScale : 1);
        if (now >= shakeUntil || amp > shakeAmp) {
          shakeAmp = amp;
          shakeUntil = now + SHAKE_MS;
        }
      }
      terrain.sync(view.tiles, flashes, now, view.pure, view.warn);
      veil.sync(view.rifts, view.tiles, view.pure, now);
      marks.sync(view.casts, preview, now);
      telegraph.sync(view.boss?.alive ? view.boss.windup : null);
      for (let i = 0; i < minionDiscs.length; i += 1) minionDiscs[i]?.sync(view.minions[i]?.windup ?? null);
      if (!heldPose || now >= stopUntil) {
        syncBoss(boss, view.boss, camera);
        minions.sync(view.minions);
        syncAvatars(avatars, view.players);
        heldPose = now < stopUntil;
      }
      particles.step(visualDt);
      const me = view.players.find((player) => player.local);
      const focusX = me?.x ?? 0;
      const focusZ = me?.z ?? 0;
      const portrait = camera.aspect < 0.9;
      const fov = portrait ? 52 : 38;
      const distance = portrait ? 14.8 : 11.5;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      desired.set(focusX, Math.sin(PITCH) * distance, focusZ + Math.cos(PITCH) * distance);
      look.set(focusX, 0.7, focusZ);
      const nextFollow = me?.id ?? null;
      if (!hasFramed || followId !== nextFollow) {
        base.copy(desired);
        hasFramed = true;
        followId = nextFollow;
      } else {
        base.lerp(desired, 1 - Math.exp(-8 * visualDt));
      }
      camera.position.copy(base);
      const shake = Math.max(0, shakeUntil - now) / SHAKE_MS;
      if (shake > 0) {
        camera.position.x += Math.sin(now * 0.045) * shakeAmp * shake;
        camera.position.z += Math.cos(now * 0.037) * shakeAmp * shake;
      }
      camera.lookAt(look);
      floaters.layout(camera, width, height, now);
      renderer.render(scene, camera);
    },
    groundAt(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return null;
      pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      const point = ray.ray.intersectPlane(floor, hit);
      return point ? { x: point.x, z: point.z } : null;
    },
    setReducedShake(reduced) {
      reducedShake = reduced;
    },
    dispose() {
      abort.abort();
      floaters.clear();
      renderer.dispose();
    },
  };

  function resize(): void {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 1 || height < 1) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
  }
}

function createAvatars(scene: Scene): Avatar[] {
  const avatars: Avatar[] = [];
  for (let i = 0; i < MAX_PLAYERS; i += 1) {
    const hero = createHero();
    hero.group.visible = false;
    scene.add(hero.group);
    avatars.push({ hero, used: false });
  }
  return avatars;
}

function syncAvatars(avatars: Avatar[], players: RenderFrame["players"]): void {
  const byId = new Map<string, Avatar>();
  for (const avatar of avatars) {
    const id = avatar.hero.group.userData.id as string | undefined;
    if (avatar.used && id) byId.set(id, avatar);
  }

  const seen = new Set<string>();
  for (const player of players) {
    seen.add(player.id);
    let avatar = byId.get(player.id);
    if (!avatar) {
      avatar = avatars.find((candidate) => !candidate.used);
      if (!avatar) continue;
      avatar.used = true;
      avatar.hero.group.userData.id = player.id;
      avatar.hero.group.visible = true;
    }
    avatar.hero.setRole(player.role);
    avatar.hero.setCasting(player.skill !== 0);
    avatar.hero.ring.visible = player.local;
    avatar.hero.group.position.set(player.x, FLOOR_Y, player.z);
    avatar.hero.group.rotation.y = player.yaw;
  }

  for (const avatar of avatars) {
    const id = avatar.hero.group.userData.id as string | undefined;
    if (!avatar.used || !id || seen.has(id)) continue;
    avatar.used = false;
    avatar.hero.group.visible = false;
    avatar.hero.ring.visible = false;
    delete avatar.hero.group.userData.id;
  }
}

function createTerrain(scene: Scene): {
  sync: (
    tiles: RenderFrame["tiles"],
    flashes: Map<number, number>,
    now: number,
    pure: readonly number[],
    warn: readonly number[],
  ) => void;
} {
  const flat = lambert(0xffffff);
  const cap = batch(new BoxGeometry(0.94, 0.1, 0.94), flat);
  const wall = batch(new BoxGeometry(0.76, 1.02, 0.76), flat);
  const plank = batch(plankGeometry(), flat);
  const well = batch(wellWalls(), flat);
  const pitFloor = batch(new BoxGeometry(0.72, 0.06, 0.72), basic(VOID));
  const rim = batch(rimGeometry(), basic(0xffffff));
  const fireOuter = batch(new ConeGeometry(0.28, 0.42, 7), basic(0xffffff));
  const fireCore = batch(new ConeGeometry(0.14, 0.5, 6), basic(0xffffff));
  const lavaPool = batch(new BoxGeometry(0.72, 0.08, 0.72), basic(0xffffff));
  const rubble = batch(new BoxGeometry(0.46, 0.22, 0.46), flat);
  const mud = batch(new BoxGeometry(0.78, 0.08, 0.78), flat);
  const obsidian = batch(new BoxGeometry(0.86, 1.28, 0.86), flat);
  const obsidianThick = batch(new BoxGeometry(1.02, 1.62, 1.02), flat);
  scene.add(cap, wall, plank, well, pitFloor, rim, fireOuter, fireCore, lavaPool, rubble, mud, obsidian, obsidianThick);
  const dummy = new Object3D();
  const tint = new Color();

  return {
    sync(tiles, flashes, now, pure, warn) {
      const pureSet = new Set(pure);
      const warnSet = new Set(warn);
      let capN = 0;
      let wallN = 0;
      let plankN = 0;
      let wellN = 0;
      let pitN = 0;
      let rimN = 0;
      let fireN = 0;
      let lavaN = 0;
      let rubbleN = 0;
      let mudN = 0;
      let obsidianN = 0;
      let thickN = 0;
      const blink = Math.floor(now / 140) % 2 === 0;
      const count = Math.min(tiles.length, CELL_COUNT);
      for (let n = 0; n < count; n += 1) {
        const tile = tiles[n];
        const place = cellCenter(n);
        const lit = (flashes.get(n) ?? 0) > now;
        const pitTile = tile === 1 || tile === 3 || tile === 5 || tile === 6 || tile === 7 || tile === 8;
        const plankTile = tile === 3 || tile === 5 || tile === 7 || tile === 8 || tile === 10 || tile === 11;
        const fireTile = tile === 4 || tile === 5 || tile === 8;
        const lavaTile = tile === 9 || tile === 10 || tile === 11 || tile === 14;
        const rubbleTile = tile === 12 || tile === 13;
        const shellTile = tile === 15;
        const mudTile = tile === 18;
        const warn = tile === 6 || tile === 7 || tile === 8 || tile === 11;
        if (tile === 0 || tile === 4 || tile === 9 || rubbleTile || shellTile || mudTile) {
          const ground = mudTile ? 0x6a4a22 : shellTile ? 0x4e565c : lit ? 0xf6f1e8 : 0xe4d5c0;
          const tinted = warnSet.has(n) ? pulseHex(ground, 0x9a3412, now, n) : pureSet.has(n) ? mixHex(ground, 0xc5d7b2, 0.42) : ground;
          stamp(cap, capN, place.x, 0.08, place.z, tinted, 1, dummy, tint);
          capN += 1;
        }
        if (rubbleTile) {
          stamp(rubble, rubbleN, place.x, 0.24, place.z, tile === 13 ? 0x2c2826 : 0x8d8478, 1, dummy, tint);
          rubbleN += 1;
        }
        if (mudTile) {
          stamp(mud, mudN, place.x, 0.2, place.z, 0x5a2d6b, 1, dummy, tint);
          mudN += 1;
        }
        if (tile === 16) {
          stamp(obsidian, obsidianN, place.x, 0.72, place.z, 0x1c1917, 1, dummy, tint);
          obsidianN += 1;
        }
        if (tile === 17) {
          stamp(obsidianThick, thickN, place.x, 0.9, place.z, 0x0c0a09, 1, dummy, tint);
          thickN += 1;
        }
        if (tile === 2) {
          const wallColor = lit ? WALL_LIT : WALL;
          stamp(wall, wallN, place.x, 0.58, place.z, warnSet.has(n) ? pulseHex(wallColor, 0x9a3412, now, n) : wallColor, 1, dummy, tint);
          wallN += 1;
        }
        if (plankTile) {
          stamp(plank, plankN, place.x, 0.2, place.z, WOOD, 1, dummy, tint);
          plankN += 1;
        }
        if (pitTile) {
          stamp(well, wellN, place.x, 0.16, place.z, 0x4a433c, 1, dummy, tint);
          wellN += 1;
          stamp(pitFloor, pitN, place.x, -0.5, place.z, 0xffffff, 1, dummy, tint);
          pitN += 1;
        }
        if (warn && blink) {
          stamp(rim, rimN, place.x, 0.2, place.z, RIM_FLASH, 1, dummy, tint);
          rimN += 1;
        }
        if (fireTile || lavaTile) {
          const flick = 0.9 + 0.12 * Math.sin(now * 0.01 + n);
          const y = lavaTile ? (plankTile ? 0.34 : 0.22) : plankTile ? 0.52 : 0.44;
          stamp(fireOuter, fireN, place.x, y, place.z, lavaTile ? LAVA : FIRE, lavaTile ? 0.55 : flick, dummy, tint);
          stamp(fireCore, fireN, place.x, y + 0.04, place.z, lavaTile ? LAVA_CORE : FIRE_CORE, flick, dummy, tint);
          fireN += 1;
        }
        if (lavaTile) {
          const pool = warnSet.has(n) ? pulseHex(LAVA_POOL, 0x9a3412, now, n) : LAVA_POOL;
          stamp(lavaPool, lavaN, place.x, plankTile ? 0.26 : 0.14, place.z, pool, 1, dummy, tint);
          lavaN += 1;
        }
      }
      commit(cap, capN);
      commit(wall, wallN);
      commit(plank, plankN);
      commit(well, wellN);
      commit(pitFloor, pitN);
      commit(rim, rimN);
      commit(fireOuter, fireN);
      commit(fireCore, fireN);
      commit(lavaPool, lavaN);
      commit(rubble, rubbleN);
      commit(mud, mudN);
      commit(obsidian, obsidianN);
      commit(obsidianThick, thickN);
    },
  };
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

function pulseHex(from: number, to: number, now: number, salt: number): number {
  const wave = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * 0.02 + salt));
  return mixHex(from, to, wave);
}

function createVeil(scene: Scene): {
  sync: (rifts: RenderFrame["rifts"], tiles: RenderFrame["tiles"], pure: readonly number[], now: number) => void;
} {
  const flat = lambert(0xffffff);
  const crack = batch(new BoxGeometry(0.28, 0.08, 0.72), flat);
  const glow = batch(new ConeGeometry(0.16, 0.55, 7), basic(0xffffff));
  const ring = new InstancedMesh(
    new RingGeometry(0.34, 0.46, 16),
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
    CELL_COUNT,
  );
  ring.geometry.rotateX(-Math.PI / 2);
  ring.frustumCulled = false;
  ring.count = 0;
  scene.add(crack, glow, ring);
  const dummy = new Object3D();
  const tint = new Color();
  return {
    sync(rifts, tiles, pure, now) {
      let crackN = 0;
      let glowN = 0;
      let ringN = 0;
      const pulse = 0.75 + 0.25 * Math.sin(now * 0.008);
      for (const rift of rifts) {
        for (const index of rift.cells) {
          const tile = tiles[index];
          if (tile === 16 || tile === 17) continue;
          const place = cellCenter(index);
          const yaw = rift.size === "large" ? 0.4 : 0.9;
          dummy.position.set(place.x, 0.16, place.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          crack.setMatrixAt(crackN, dummy.matrix);
          crack.setColorAt(crackN, tint.setHex(rift.sealed ? 0x3f3a36 : 0x2a1020));
          crackN += 1;
          if (rift.sealed) continue;
          dummy.position.set(place.x, 0.42, place.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(pulse, pulse, pulse);
          dummy.updateMatrix();
          glow.setMatrixAt(glowN, dummy.matrix);
          glow.setColorAt(glowN, tint.setHex(rift.warning ? 0xc2410c : 0x7c3aed));
          glowN += 1;
        }
      }
      for (const index of pure) {
        const place = cellCenter(index);
        dummy.position.set(place.x, 0.2, place.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        ring.setMatrixAt(ringN, dummy.matrix);
        ring.setColorAt(ringN, tint.setHex(0x86efac));
        ringN += 1;
      }
      commit(crack, crackN);
      commit(glow, glowN);
      ring.count = ringN;
      ring.visible = ringN > 0;
      ring.instanceMatrix.needsUpdate = true;
      if (ring.instanceColor) ring.instanceColor.needsUpdate = true;
    },
  };
}

function plankGeometry(): BufferGeometry {
  const boards = [-0.18, 0, 0.18].map((x) => {
    const board = new BoxGeometry(0.14, 0.08, 0.9);
    board.translate(x, 0, 0);
    return board;
  });
  const merged = mergeGeometries(boards);
  return merged ?? boards[0]!;
}

function wellWalls(): BufferGeometry {
  const height = 0.7;
  const thick = 0.1;
  const parts = [
    [0, -0.4, 0.9, thick],
    [0, 0.4, 0.9, thick],
    [-0.4, 0, thick, 0.7],
    [0.4, 0, thick, 0.7],
  ].map(([x, z, w, d]) => {
    const side = new BoxGeometry(w, height, d);
    side.translate(x, -height / 2, z);
    return side;
  });
  return mergeGeometries(parts) ?? parts[0]!;
}

function rimGeometry(): TorusGeometry {
  const rim = new TorusGeometry(0.36, 0.055, 6, 18);
  rim.rotateX(Math.PI / 2);
  return rim;
}

function createMinions(
  scene: Scene,
  puff: (x: number, z: number) => void,
): { sync: (minions: RenderFrame["minions"]) => void } {
  const kinds = {
    grunt: figureBatches(scene, createMinion()),
    rhino: figureBatches(scene, createRhino()),
    ooze: figureBatches(scene, createOoze()),
  };
  const line = new InstancedMesh(new BoxGeometry(0.16, 0.05, 1), basic(0xc2410c), ENEMY_CAP);
  line.frustumCulled = false;
  line.count = 0;
  scene.add(line);
  const white = new Color(0xffffff);
  const ash = new Color(0xb8b2aa);
  const lineTint = new Color(0xc2410c);
  const last = new Map<number, { x: number; z: number }>();
  const dummy = new Object3D();
  return {
    sync(minions) {
      const shown = minions.slice(0, ENEMY_CAP);
      for (const minion of shown) {
        const prev = last.get(minion.id);
        const jump = prev ? Math.hypot(minion.x - prev.x, minion.z - prev.z) : 0;
        if (prev && jump > DUST_JUMP && jump < 2.4) puff(minion.x, minion.z);
        last.set(minion.id, { x: minion.x, z: minion.z });
      }
      for (const kind of ["grunt", "rhino", "ooze"] as const) {
        const group = shown.filter((minion) => (minion.kind ?? "grunt") === kind);
        for (const { mesh, tint } of kinds[kind]) {
          group.forEach((minion, index) => {
            const pitch = minion.pose === "windup" ? 0.7 : minion.pose === "charge" ? 0.2 : 0;
            dummy.position.set(minion.x, minion.ash ? 0.08 : FLOOR_Y, minion.z);
            dummy.rotation.order = "YXZ";
            dummy.rotation.set(pitch, minion.yaw, 0);
            const squat = minion.ash ? 0.35 : minion.pose === "stun" ? 0.72 : 1;
            dummy.scale.set(minion.ash ? 0.7 : 1, squat, minion.ash ? 0.7 : 1);
            dummy.updateMatrix();
            mesh.setMatrixAt(index, dummy.matrix);
            mesh.setColorAt(index, minion.ash ? ash : minion.flash ? white : tint);
          });
          mesh.count = group.length;
          mesh.visible = group.length > 0;
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      }
      let lines = 0;
      for (const minion of shown) {
        if (!minion.line || lines >= ENEMY_CAP) continue;
        const mark = minion.line;
        dummy.position.set(
          mark.x + Math.sin(mark.yaw) * mark.len * 0.5,
          0.14,
          mark.z + Math.cos(mark.yaw) * mark.len * 0.5,
        );
        dummy.rotation.order = "XYZ";
        dummy.rotation.set(0, mark.yaw, 0);
        dummy.scale.set(1, 1, Math.max(mark.len, 0.2));
        dummy.updateMatrix();
        line.setMatrixAt(lines, dummy.matrix);
        line.setColorAt(lines, lineTint);
        lines += 1;
      }
      line.count = lines;
      line.visible = lines > 0;
      line.instanceMatrix.needsUpdate = true;
      if (line.instanceColor) line.instanceColor.needsUpdate = true;
    },
  };
}

function figureBatches(scene: Scene, proto: Group): Array<{ mesh: InstancedMesh; tint: Color }> {
  const batches = proto.children.flatMap((child) => {
    if (!(child instanceof Mesh)) return [];
    const source = child.material;
    const tint = source instanceof MeshLambertMaterial ? source.color.clone() : new Color(0xffffff);
    const mesh = new InstancedMesh(child.geometry, lambert(0xffffff), ENEMY_CAP);
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    return [{ mesh, tint }];
  });
  return batches;
}

/** Player windup cells for everyone, plus this player's local aim preview. */
function createCellMarks(scene: Scene): {
  sync: (casts: readonly CastView[], preview: readonly number[], now: number) => void;
} {
  const square = new PlaneGeometry(0.86, 0.86);
  square.rotateX(-Math.PI / 2);
  const windup = new InstancedMesh(
    square,
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false }),
    CELL_COUNT,
  );
  const aim = new InstancedMesh(
    square,
    new MeshBasicMaterial({ color: IVORY, transparent: true, opacity: 0.42, depthWrite: false }),
    CELL_COUNT,
  );
  for (const mesh of [windup, aim]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  const dummy = new Object3D();
  const tint = new Color();
  return {
    sync(casts, preview, now) {
      const pulse = 0.82 + 0.18 * Math.sin(now * 0.03);
      let n = 0;
      for (const cast of casts) {
        tint.setHex(CAST_TINT[cast.role]);
        for (const cell of cast.cells) {
          if (n >= CELL_COUNT) break;
          place(windup, n, cell, pulse);
          windup.setColorAt(n, tint);
          n += 1;
        }
      }
      commit(windup, n);
      let m = 0;
      for (const cell of preview) {
        if (m >= CELL_COUNT) break;
        place(aim, m, cell, 1);
        m += 1;
      }
      commit(aim, m);
    },
  };

  function place(mesh: InstancedMesh, index: number, cell: number, scale: number): void {
    const center = cellCenter(cell);
    dummy.position.set(center.x, MARK_Y, center.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(scale, 1, scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }
}

function syncBoss(
  boss: ReturnType<typeof createBoss>,
  view: RenderFrame["boss"],
  camera: PerspectiveCamera,
): void {
  if (!view?.alive) {
    boss.group.visible = false;
    return;
  }
  boss.group.visible = true;
  boss.group.position.set(view.x, FLOOR_Y, view.z);
  boss.body.rotation.y = view.yaw;
  boss.setFlash(view.flash);
  const ratio = view.maxHp > 0 ? Math.max(0, Math.min(1, view.hp / view.maxHp)) : 0;
  boss.front.scale.x = Math.max(ratio, 0.001);
  boss.front.position.x = -0.85 * (1 - ratio);
  boss.bar.quaternion.copy(camera.quaternion);
}

function createTelegraph(scene: Scene): { sync: (windup: WindupView | null) => void } {
  const fillMat = new MeshBasicMaterial({
    color: YELLOW,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const edgeMat = new MeshBasicMaterial({ color: INK, depthWrite: false });
  const disc = new Mesh(new CircleGeometry(0.84, 40), fillMat);
  const edge = new Mesh(new RingGeometry(0.84, 1.08, 40), edgeMat);
  disc.rotation.x = -Math.PI / 2;
  edge.rotation.x = -Math.PI / 2;
  disc.position.y = 0.02;
  edge.position.y = 0.015;
  const group = new Group();
  group.add(edge, disc);
  group.position.y = FLOOR_Y + 0.04;
  group.visible = false;
  scene.add(group);
  return {
    sync(windup) {
      if (!windup) {
        group.visible = false;
        return;
      }
      group.visible = true;
      group.position.x = windup.x;
      group.position.z = windup.z;
      group.scale.setScalar(windup.r);
      const strike = windup.phase === "strike";
      fillMat.color.setHex(strike ? YELLOW_HOT : YELLOW);
      fillMat.opacity = strike ? 0.88 : 0.72;
    },
  };
}

function createFloaters(): {
  push: (x: number, z: number, amount: number, heavy: boolean, now: number, label?: string) => void;
  layout: (camera: PerspectiveCamera, width: number, height: number, now: number) => void;
  clear: () => void;
} {
  const layer = document.querySelector<HTMLElement>("#floaters");
  const items: Array<{ el: HTMLElement; x: number; z: number; born: number }> = [];
  const point = new Vector3();
  return {
    push(x, z, amount, heavy, now, label) {
      if (!layer || (amount <= 0 && !label)) return;
      while (items.length >= 8) items.shift()?.el.remove();
      const el = document.createElement("div");
      el.className = label ? "floater combo" : heavy ? "floater heavy" : "floater tick";
      el.textContent = label ?? String(amount);
      layer.append(el);
      items.push({ el, x, z, born: now });
    },
    layout(camera, width, height, now) {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i];
        if (!item) continue;
        const age = now - item.born;
        if (age > 700) {
          item.el.remove();
          items.splice(i, 1);
          continue;
        }
        point.set(item.x, 1.6, item.z).project(camera);
        const sx = (point.x * 0.5 + 0.5) * width;
        const sy = (-point.y * 0.5 + 0.5) * height - age * 0.045;
        item.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%)`;
        item.el.style.opacity = String(Math.max(0, 1 - age / 700));
      }
    },
    clear() {
      for (const item of items) item.el.remove();
      items.length = 0;
    },
  };
}

/** Returns the hitstop in ms the strongest damage event in this frame asks for, or 0. */
function noteFx(
  view: RenderFrame,
  flashes: Map<number, number>,
  floaters: ReturnType<typeof createFloaters>,
  burst: (kind: Burst, x: number, y: number, z: number) => void,
  now: number,
): number {
  let stop = 0;
  for (const event of view.fx) {
    if (event.cell !== null) flashes.set(event.cell, now + 120);
    const combo = event.kind === "slam" || event.kind === "lava" || event.kind === "funnel" ? COMBO_LABEL[event.kind] : undefined;
    const label =
      event.kind === "handoff"
        ? "接工"
        : event.kind === "soft"
          ? "不夠硬"
          : event.kind === "seal"
            ? "封口"
            : event.kind === "mud"
              ? "濁泥"
              : event.kind === "ash"
                ? "化灰"
                : event.kind === "victory"
                  ? "過關"
                  : combo === undefined
                    ? undefined
                    : event.amount > 0
                      ? `${combo} ${event.amount}`
                      : combo;
    floaters.push(event.x, event.z, event.amount, event.heavy, now, label);
    if (event.kind === "handoff") stop = Math.max(stop, HITSTOP_MS.handoff);
    if (event.kind) burst(BURSTS[event.kind], event.x, event.kind === "handoff" ? 1.5 : event.amount > 0 ? 1 : 0.3, event.z);
    if (event.amount <= 0) continue;
    stop = Math.max(stop, event.heavy || event.kind === "pit" ? HITSTOP_MS.heavy : HITSTOP_MS.light);
  }
  for (const [cell, until] of flashes) {
    if (until <= now) flashes.delete(cell);
  }
  return stop;
}

function batch(geometry: InstancedMesh["geometry"], material: InstancedMesh["material"]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, CELL_COUNT);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

function stamp(
  mesh: InstancedMesh,
  index: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  flick: number,
  dummy: Object3D,
  tint: Color,
): void {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, flick, 1);
  dummy.updateMatrix();
  mesh.setMatrixAt(index, dummy.matrix);
  tint.setHex(hex);
  mesh.setColorAt(index, tint);
}

function commit(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

function cellCenter(index: number): { x: number; z: number } {
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  return { x: GRID_ORIGIN + i + 0.5, z: GRID_ORIGIN + k + 0.5 };
}
