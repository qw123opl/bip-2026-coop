import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  OctahedronGeometry,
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
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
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
  TERRAIN_SHAPE,
  TICK_DT,
  castFacing,
  magmaLook,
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
  LAVA_POOL,
  INK,
  OCHRE,
  RIM_FLASH,
  SKY,
  VOID,
  VEST,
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
  setSilhouette: (on: boolean) => void;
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

  const playfield = new Group();
  scene.add(playfield);
  buildScenery(playfield);
  const terrain = createTerrain(playfield);
  const veil = createVeil(playfield);
  const marks = createCellMarks(playfield);
  const streams = createStreams(playfield);
  const rings = createRings(playfield);
  const boss = createBoss();
  boss.group.visible = false;
  playfield.add(boss.group);
  const particles = createParticles(playfield);
  const minions = createMinions(playfield, particles.puff, particles.drip);
  const telegraph = createTelegraph(playfield);
  const minionDiscs = Array.from({ length: ENEMY_CAP }, () => createTelegraph(playfield));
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
  let silhouette = false;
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
      const stop = noteFx(view, flashes, floaters, particles.burst, rings.pulse, now);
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
      terrain.sync(view.tiles, view.rise, view.heat, flashes, now, view.pure, view.warn);
      veil.sync(view.rifts, view.tiles, view.pure, now);
      marks.sync(view.casts, preview, view.players, now);
      streams.sync(view.casts, preview, view.players);
      telegraph.sync(view.boss?.alive ? view.boss.windup : null);
      for (let i = 0; i < minionDiscs.length; i += 1) minionDiscs[i]?.sync(view.minions[i]?.windup ?? null);
      if (!heldPose || now >= stopUntil) {
        syncBoss(boss, view.boss, camera);
        minions.sync(view.minions, now, rings.pulse);
        syncAvatars(avatars, view.players, view.casts, preview, now);
        heldPose = now < stopUntil;
      }
      rings.step(now);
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
    setSilhouette(on) {
      if (on === silhouette) return;
      silhouette = on;
      playfield.visible = !on;
      scene.background = new Color(on ? 0xb5b8bc : SKY);
      for (const avatar of avatars) avatar.hero.setSilhouette(on);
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

const castClock = new Map<string, number>();

function syncAvatars(
  avatars: Avatar[],
  players: RenderFrame["players"],
  casts: readonly CastView[],
  preview: readonly number[],
  now: number,
): void {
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
    avatar.hero.setTeam(player.color);
    const cast = casts.find((item) => item.id === player.id);
    let phase = 0;
    if (player.skill !== 0) {
      const started = castClock.get(player.id) ?? now;
      if (!castClock.has(player.id)) castClock.set(player.id, started);
      const elapsed = now - started;
      phase = elapsed < 480 ? Math.min(1, elapsed / 480) : 0.4;
    } else {
      castClock.delete(player.id);
      if (player.local && preview.length > 0) phase = 0.22;
    }
    avatar.hero.setPose(phase);
    avatar.hero.ring.visible = player.local && avatar.hero.group.userData.silhouette !== true;
    avatar.hero.group.position.set(player.x, FLOOR_Y, player.z);
    avatar.hero.group.rotation.y = facing(player, cast, preview);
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

function facing(
  player: RenderFrame["players"][number],
  cast: CastView | undefined,
  preview: readonly number[],
): number {
  if (cast) {
    const index = cast.cells[0];
    const center = index === undefined ? null : cellCenter(index);
    return castFacing(player.x, player.z, player.yaw, cast.x, cast.z, center?.x ?? null, center?.z ?? null);
  }
  const cell = player.local ? preview[preview.length - 1] : undefined;
  if (cell === undefined) return player.yaw;
  const center = cellCenter(cell);
  return Math.atan2(center.x - player.x, center.z - player.z);
}

function createTerrain(scene: Object3D): {
  sync: (
    tiles: RenderFrame["tiles"],
    rise: readonly number[],
    heat: readonly number[],
    flashes: Map<number, number>,
    now: number,
    pure: readonly number[],
    warn: readonly number[],
  ) => void;
} {
  const flat = lambert(0xffffff);
  const groundShape = TERRAIN_SHAPE.ground;
  const wallShape = TERRAIN_SHAPE.wall;
  const rubbleShape = TERRAIN_SHAPE.rubble;
  const shellShape = TERRAIN_SHAPE.shell;
  const obsidianShape = TERRAIN_SHAPE.obsidian;
  const thickShape = TERRAIN_SHAPE.obsidianThick;
  const spikeShape = TERRAIN_SHAPE.obsidianRubble;
  const cap = batch(new BoxGeometry(groundShape.span, groundShape.height, groundShape.span), flat);
  const wall = batch(new BoxGeometry(wallShape.span, wallShape.height, wallShape.span), flat);
  const plank = batch(plankGeometry(), flat);
  const well = batch(wellWalls(), flat);
  const pitFloor = batch(new BoxGeometry(0.72, 0.06, 0.72), basic(VOID));
  const rim = batch(rimGeometry(), basic(0xffffff));
  const fireOuter = batch(new ConeGeometry(0.28, 0.42, 7), basic(0xffffff));
  const fireCore = batch(new ConeGeometry(0.14, 0.5, 6), basic(0xffffff));
  const lavaPool = batch(new BoxGeometry(0.86, 0.06, 0.86), basic(0xffffff));
  const rubble = batch(new BoxGeometry(rubbleShape.span, rubbleShape.height, rubbleShape.span * 0.72), flat);
  const spike = batch(new ConeGeometry(spikeShape.span * 0.45, spikeShape.height, 5), flat);
  const shell = batch(new BoxGeometry(shellShape.span, shellShape.height, shellShape.span), flat);
  const shellLip = batch(rimGeometry(), flat);
  const mudLump = batch(new SphereGeometry(0.16, 6, 5), flat);
  const sprout = batch(new ConeGeometry(0.07, 0.4, 5), flat);
  const obsidian = batch(new BoxGeometry(obsidianShape.span, obsidianShape.height, obsidianShape.span), flat);
  const obsidianThick = batch(new BoxGeometry(thickShape.span, thickShape.height, thickShape.span), flat);
  const thickRim = batch(rimGeometry(), basic(0xffffff));
  scene.add(
    cap,
    wall,
    plank,
    well,
    pitFloor,
    rim,
    fireOuter,
    fireCore,
    lavaPool,
    rubble,
    spike,
    shell,
    shellLip,
    mudLump,
    sprout,
    obsidian,
    obsidianThick,
    thickRim,
  );
  const dummy = new Object3D();
  const tint = new Color();
  const prev = new Uint8Array(CELL_COUNT);
  const igniteAt = new Float64Array(CELL_COUNT);
  const quenchAt = new Float64Array(CELL_COUNT);
  let primed = false;

  return {
    sync(tiles, rise, heat, flashes, now, pure, warn) {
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
      let spikeN = 0;
      let shellN = 0;
      let lipN = 0;
      let lumpN = 0;
      let sproutN = 0;
      let obsidianN = 0;
      let thickN = 0;
      let thickRimN = 0;
      const blink = Math.floor(now / 140) % 2 === 0;
      const count = Math.min(tiles.length, CELL_COUNT);
      for (let n = 0; n < count; n += 1) {
        const tile = tiles[n] ?? 0;
        if (primed && (prev[n] === 12 || prev[n] === 13) && tile === 14) igniteAt[n] = now;
        if (primed && prev[n] === 14 && (tile === 16 || tile === 17)) quenchAt[n] = now;
        prev[n] = tile;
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
        if (tile === 0 || tile === 4 || tile === 9 || rubbleTile || mudTile) {
          const ground = mudTile ? 0x6a4a22 : lit ? 0xf6f1e8 : 0xe4d5c0;
          const tinted = warnSet.has(n) ? pulseHex(ground, 0x9a3412, now, n) : pureSet.has(n) ? mixHex(ground, 0xc5d7b2, 0.42) : ground;
          stamp(cap, capN, place.x, groundShape.height / 2, place.z, tinted, 1, dummy, tint);
          capN += 1;
        }
        if (pureSet.has(n) && !pitTile && tile !== 2 && tile !== 16 && tile !== 17) {
          for (const [ox, oz] of LUMPS) {
            stamp(sprout, sproutN, place.x + ox * 1.4, 0.2, place.z + oz * 1.4, 0x86efac, 1, dummy, tint);
            sproutN += 1;
          }
        }
        if (tile === 12) {
          for (let lump = 0; lump < rubbleShape.lumps; lump += 1) {
            const ox = (lump - 1) * 0.18;
            const oz = (lump === 1 ? 0.12 : -0.08);
            const hotRubble = (heat[n] ?? 0) > 20;
            stamp(
              rubble,
              rubbleN,
              place.x + ox,
              rubbleShape.height * 0.45,
              place.z + oz,
              hotRubble ? 0xc2410c : 0x8d8478,
              0.72 + lump * 0.16,
              dummy,
              tint,
              lump,
            );
            rubbleN += 1;
          }
        }
        if (tile === 13) {
          stamp(spike, spikeN, place.x, spikeShape.height / 2, place.z, 0x1c1917, 1, dummy, tint, 0.4);
          stamp(spike, spikeN + 1, place.x + 0.16, spikeShape.height * 0.28, place.z - 0.1, 0x2c2826, 0.65, dummy, tint, -0.6);
          spikeN += 2;
        }
        if (shellTile) {
          stamp(shell, shellN, place.x, shellShape.height / 2, place.z, 0x9aa7b0, 1, dummy, tint);
          shellN += 1;
          stamp(shellLip, lipN, place.x, shellShape.lip, place.z, 0x2e353b, 1, dummy, tint);
          lipN += 1;
        }
        if (mudTile) {
          for (let lump = 0; lump < 4; lump += 1) {
            const spot = LUMPS[lump] ?? LUMPS[0];
            stamp(mudLump, lumpN, place.x + (spot?.[0] ?? 0), 0.16, place.z + (spot?.[1] ?? 0), lump % 2 ? 0x5a3a18 : 0x6d4a28, 0.7 + (lump % 3) * 0.2, dummy, tint);
            lumpN += 1;
          }
        }
        const quench = quenchAt[n] ?? 0;
        const quenching = quench > 0 && now - quench < 650;
        const grown = quenching ? Math.min(1, (now - quench) / 650) : 1;
        if (tile === 16) {
          stamp(obsidian, obsidianN, place.x, (obsidianShape.height * grown) / 2, place.z, 0x1c1917, grown, dummy, tint);
          obsidianN += 1;
          if ((heat[n] ?? 0) > 0) {
            stamp(fireOuter, fireN, place.x, obsidianShape.height * grown + 0.28, place.z, 0xff5a1f, 1.4, dummy, tint, 0, 0.45, 0.45);
            fireN += 1;
          }
        }
        if (tile === 17) {
          stamp(obsidianThick, thickN, place.x, (thickShape.height * grown) / 2, place.z, 0x0c0a09, grown, dummy, tint);
          thickN += 1;
          stamp(thickRim, thickRimN, place.x, thickShape.height * grown * 0.94, place.z, 0xfff1c2, 1, dummy, tint, 0, 1.85, 1.85);
          thickRimN += 1;
        }
        if (tile === 2) {
          const wallColor = lit ? WALL_LIT : 0x5c6a60;
          const lift = rise[n] ?? 1;
          stamp(
            wall,
            wallN,
            place.x,
            (wallShape.height * lift) / 2,
            place.z,
            warnSet.has(n) ? pulseHex(wallColor, 0x9a3412, now, n) : wallColor,
            Math.max(lift, 0.04),
            dummy,
            tint,
          );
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
        if (fireTile) {
          const flick = 0.9 + 0.12 * Math.sin(now * 0.01 + n);
          const y = plankTile ? 0.52 : 0.44;
          stamp(fireOuter, fireN, place.x, y, place.z, FIRE, flick, dummy, tint);
          stamp(fireCore, fireN, place.x, y + 0.04, place.z, FIRE_CORE, flick, dummy, tint);
          fireN += 1;
        }
        if (lavaTile || quenching) {
          const look = tile === 14 ? magmaLook(heat[n] ?? 0) : { color: quenching ? 0x2a0908 : LAVA, plume: quenching ? 0.7 : 0.45 };
          let plume = look.plume;
          const litAt = igniteAt[n] ?? 0;
          if (litAt > 0 && now - litAt < 420) plume *= (now - litAt) / 420;
          if (quenching) plume *= 1 - (now - quench) / 650;
          const narrow = plume > 0.45 ? 0.32 : 1.15;
          const flame = plume > 0.45 ? 0xffb020 : look.color;
          stamp(fireOuter, fireN, place.x, plume * 0.85, place.z, flame, plume / 0.26, dummy, tint, 0, narrow, narrow);
          stamp(fireCore, fireN, place.x, plume * 0.7, place.z, 0xfff6d0, plume / 0.34, dummy, tint, 0, narrow * 0.45, narrow * 0.45);
          fireN += 1;
        }
        if (lavaTile) {
          const look = tile === 14 ? magmaLook(heat[n] ?? 0) : { color: LAVA_POOL, plume: 0 };
          const pool = warnSet.has(n) ? pulseHex(look.color, 0x9a3412, now, n) : look.color;
          const poolWide = look.plume > 0.45 ? 0.42 : 1;
          stamp(lavaPool, lavaN, place.x, plankTile ? 0.22 : 0.08, place.z, pool, 1, dummy, tint, 0, poolWide, poolWide);
          lavaN += 1;
        }
      }
      primed = true;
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
      commit(spike, spikeN);
      commit(shell, shellN);
      commit(shellLip, lipN);
      commit(mudLump, lumpN);
      commit(sprout, sproutN);
      commit(obsidian, obsidianN);
      commit(obsidianThick, thickN);
      commit(thickRim, thickRimN);
    },
  };
}

const LUMPS: ReadonlyArray<readonly [number, number]> = [
  [-0.22, -0.12],
  [0.2, -0.16],
  [-0.08, 0.2],
  [0.18, 0.14],
];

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

function createVeil(scene: Object3D): {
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
          const shape = rift.sealed ? TERRAIN_SHAPE.riftSealed : rift.size === "large" ? TERRAIN_SHAPE.riftLarge : TERRAIN_SHAPE.riftSmall;
          const yaw = rift.size === "large" ? 0.4 : 0.9;
          dummy.position.set(place.x, rift.sealed ? 0.16 : shape.height / 2, place.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(
            rift.sealed ? 2.6 : shape.span / 0.28,
            rift.sealed ? 3.2 : 1,
            rift.sealed ? 0.7 : rift.size === "large" ? 1.35 : 0.72,
          );
          dummy.updateMatrix();
          crack.setMatrixAt(crackN, dummy.matrix);
          crack.setColorAt(crackN, tint.setHex(rift.sealed ? 0xe7dfd2 : 0x2a1020));
          crackN += 1;
          if (rift.size === "large" && !rift.sealed) {
            dummy.rotation.set(0, yaw + Math.PI / 2, 0);
            dummy.updateMatrix();
            crack.setMatrixAt(crackN, dummy.matrix);
            crack.setColorAt(crackN, tint.setHex(0x2a1020));
            crackN += 1;
          }
          if (rift.sealed) {
            dummy.position.set(place.x, 0.16, place.z);
            dummy.rotation.set(0, yaw + Math.PI / 2, 0);
            dummy.scale.set(2.6, 3.2, 0.7);
            dummy.updateMatrix();
            crack.setMatrixAt(crackN, dummy.matrix);
            crack.setColorAt(crackN, tint.setHex(0xf4efe4));
            crackN += 1;
            continue;
          }
          const glowScale = (rift.warning ? 1.45 : 1) * pulse * (rift.size === "large" ? 1.4 : 0.75);
          dummy.position.set(place.x, 0.28 + shape.height, place.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(glowScale, glowScale, glowScale);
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
  scene: Object3D,
  puff: (x: number, z: number) => void,
  drip: (x: number, z: number) => void,
): {
  sync: (
    minions: RenderFrame["minions"],
    now: number,
    pulse: (x: number, z: number, color: number, radius: number) => void,
  ) => void;
} {
  const kinds = {
    grunt: figureBatches(scene, createMinion()),
    rhino: figureBatches(scene, createRhino()),
    ooze: figureBatches(scene, createOoze()),
  };
  const line = new InstancedMesh(new BoxGeometry(0.36, 0.08, 1), basic(0xff9a3c), ENEMY_CAP);
  const fill = new InstancedMesh(new BoxGeometry(0.22, 0.08, 1), basic(0xfff3c4), ENEMY_CAP);
  const tip = new InstancedMesh(new ConeGeometry(0.2, 0.42, 4), basic(0xffe14a), ENEMY_CAP);
  const star = new InstancedMesh(new OctahedronGeometry(0.18, 0), basic(0xffe14a), ENEMY_CAP);
  for (const mesh of [line, fill, tip, star]) {
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
  }
  const white = new Color(0xffffff);
  const ash = new Color(0xb8b2aa);
  const lineTint = new Color(0xff9a3c);
  const fillTint = new Color(0xfff3c4);
  const last = new Map<number, { x: number; z: number }>();
  const hurtUntil = new Map<number, number>();
  const wasStun = new Map<number, boolean>();
  const dripped = new Map<number, number>();
  const dummy = new Object3D();
  return {
    sync(minions, now, pulse) {
      const shown = minions.slice(0, ENEMY_CAP);
      for (const minion of shown) {
        const prev = last.get(minion.id);
        const jump = prev ? Math.hypot(minion.x - prev.x, minion.z - prev.z) : 0;
        if (prev && jump > DUST_JUMP && jump < 2.4) puff(minion.x, minion.z);
        last.set(minion.id, { x: minion.x, z: minion.z });
      }
      for (const kind of ["grunt", "rhino", "ooze"] as const) {
        const group = shown.filter((minion) => (minion.kind ?? "grunt") === kind);
        const bulk = kind === "rhino" ? 1.45 : kind === "ooze" ? 1.25 : 0.88;
        for (const minion of group) {
          if (minion.pose === "stun" && !wasStun.get(minion.id)) {
            hurtUntil.set(minion.id, now + 240);
            pulse(minion.x, minion.z, 0xfff6d0, 1.6);
          }
          wasStun.set(minion.id, minion.pose === "stun");
          if (kind === "ooze" && !minion.ash && now - (dripped.get(minion.id) ?? 0) > 420) {
            dripped.set(minion.id, now);
            drip(minion.x, minion.z);
          }
        }
        for (const { mesh, tint } of kinds[kind]) {
          group.forEach((minion, index) => {
            const pitch = minion.ash ? 1.25 : minion.pose === "windup" ? 0.5 : minion.pose === "charge" ? 0.2 : 0;
            dummy.position.set(minion.x, minion.ash ? 0.08 : FLOOR_Y, minion.z);
            dummy.rotation.order = "YXZ";
            dummy.rotation.set(pitch, minion.yaw, 0);
            const squat = minion.ash ? 0.5 : minion.pose === "stun" ? 0.72 : 1;
            dummy.scale.set(bulk, bulk * squat, bulk * (minion.ash ? 1.6 : 1));
            dummy.updateMatrix();
            mesh.setMatrixAt(index, dummy.matrix);
            const hit = minion.flash && (minion.pose !== "stun" || now < (hurtUntil.get(minion.id) ?? 0));
            mesh.setColorAt(index, minion.ash ? ash : hit ? white : tint);
          });
          mesh.count = group.length;
          mesh.visible = group.length > 0;
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      }
      let lines = 0;
      let stars = 0;
      for (const minion of shown) {
        if (minion.pose === "stun" && stars < ENEMY_CAP) {
          dummy.position.set(minion.x, 1.9, minion.z);
          dummy.rotation.set(now * 0.008, now * 0.01, 0);
          dummy.scale.setScalar(2.1);
          dummy.updateMatrix();
          star.setMatrixAt(stars, dummy.matrix);
          star.setColorAt(stars, fillTint);
          stars += 1;
        } else if (minion.flash && !minion.ash && stars < ENEMY_CAP) {
          dummy.position.set(minion.x, 1.15, minion.z);
          dummy.rotation.set(0, now * 0.01, 0.4);
          dummy.scale.setScalar(1.4);
          dummy.updateMatrix();
          star.setMatrixAt(stars, dummy.matrix);
          star.setColorAt(stars, lineTint);
          stars += 1;
        }
        if (!minion.line || lines >= ENEMY_CAP) continue;
        const mark = minion.line;
        const len = Math.max(mark.len, 0.2);
        const filled = Math.max(len * (mark.fill ?? 1), 0.08);
        dummy.position.set(mark.x + Math.sin(mark.yaw) * len * 0.5, 0.12, mark.z + Math.cos(mark.yaw) * len * 0.5);
        dummy.rotation.order = "XYZ";
        dummy.rotation.set(0, mark.yaw, 0);
        dummy.scale.set(1, 1, len);
        dummy.updateMatrix();
        line.setMatrixAt(lines, dummy.matrix);
        line.setColorAt(lines, lineTint);
        dummy.position.set(mark.x + Math.sin(mark.yaw) * filled * 0.5, 0.16, mark.z + Math.cos(mark.yaw) * filled * 0.5);
        dummy.scale.set(1, 1, filled);
        dummy.updateMatrix();
        fill.setMatrixAt(lines, dummy.matrix);
        fill.setColorAt(lines, fillTint);
        dummy.position.set(mark.x + Math.sin(mark.yaw) * len, 0.16, mark.z + Math.cos(mark.yaw) * len);
        dummy.rotation.set(Math.PI / 2, mark.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tip.setMatrixAt(lines, dummy.matrix);
        tip.setColorAt(lines, fillTint);
        lines += 1;
      }
      commit(line, lines);
      commit(fill, lines);
      commit(tip, lines);
      commit(star, stars);
    },
  };
}

function figureBatches(scene: Object3D, proto: Group): Array<{ mesh: InstancedMesh; tint: Color }> {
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

/** Builder cells are an outline. Shatter cells are an arrow. Ember cells are a heat disc. */
function createCellMarks(scene: Object3D): {
  sync: (casts: readonly CastView[], preview: readonly number[], players: RenderFrame["players"], now: number) => void;
} {
  const frame = frameGeometry();
  const outline = new InstancedMesh(
    frame,
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }),
    CELL_COUNT,
  );
  const discGeo = new CircleGeometry(0.38, 16);
  discGeo.rotateX(-Math.PI / 2);
  const disc = new InstancedMesh(
    discGeo,
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
    CELL_COUNT,
  );
  const arrow = new InstancedMesh(arrowGeometry(), basic(OCHRE), 8);
  for (const mesh of [outline, disc, arrow]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  const dummy = new Object3D();
  const tint = new Color();
  return {
    sync(casts, preview, players, now) {
      const pulse = 0.82 + 0.18 * Math.sin(now * 0.03);
      const me = players.find((player) => player.local);
      const aimed: Array<{ role: Role; cells: readonly number[]; x: number; z: number }> = casts.map((cast) => ({
        role: cast.role,
        cells: cast.cells,
        x: cast.x,
        z: cast.z,
      }));
      if (me && preview.length > 0) aimed.push({ role: me.role, cells: preview, x: me.x, z: me.z });
      let outlines = 0;
      let discs = 0;
      let arrows = 0;
      for (const cast of aimed) {
        tint.setHex(CAST_TINT[cast.role]);
        if (cast.role === "builder") {
          for (const cell of cast.cells) {
            if (outlines >= CELL_COUNT) break;
            place(outline, outlines, cell, pulse);
            outline.setColorAt(outlines, tint);
            outlines += 1;
          }
        } else if (cast.role === "ember") {
          for (const cell of cast.cells) {
            if (discs >= CELL_COUNT) break;
            place(disc, discs, cell, 1);
            disc.setColorAt(discs, tint);
            discs += 1;
          }
        } else if (arrows < 8 && cast.cells.length > 0) {
          const from = cellCenter(cast.cells[0] ?? 0);
          const to = cellCenter(cast.cells[cast.cells.length - 1] ?? 0);
          const dx = to.x - from.x;
          const dz = to.z - from.z;
          const len = Math.max(Math.hypot(dx, dz), 0.8);
          dummy.position.set((from.x + to.x) / 2, MARK_Y, (from.z + to.z) / 2);
          dummy.rotation.set(0, Math.atan2(dx, dz), 0);
          dummy.scale.set(1, 1, len);
          dummy.updateMatrix();
          arrow.setMatrixAt(arrows, dummy.matrix);
          arrow.setColorAt(arrows, tint);
          arrows += 1;
        }
      }
      commit(outline, outlines);
      commit(disc, discs);
      commit(arrow, arrows);
      void now;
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

function frameGeometry(): BufferGeometry {
  const t = 0.08;
  const s = 0.92;
  const parts = [
    [0, s / 2 - t / 2, s, t],
    [0, -s / 2 + t / 2, s, t],
    [-s / 2 + t / 2, 0, t, s - t * 2],
    [s / 2 - t / 2, 0, t, s - t * 2],
  ].map(([x, z, w, d]) => {
    const edge = new BoxGeometry(w, 0.04, d);
    edge.translate(x ?? 0, 0, z ?? 0);
    return edge;
  });
  return mergeGeometries(parts) ?? parts[0]!;
}

function arrowGeometry(): BufferGeometry {
  const shaft = new BoxGeometry(0.12, 0.04, 1);
  const head = new ConeGeometry(0.18, 0.36, 4);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0, 0.55);
  return mergeGeometries([shaft, head]) ?? shaft;
}

function createStreams(scene: Object3D): {
  sync: (casts: readonly CastView[], preview: readonly number[], players: RenderFrame["players"]) => void;
} {
  const mesh = new InstancedMesh(new CylinderGeometry(0.04, 0.04, 1, 5), basic(FIRE), 8);
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  const dummy = new Object3D();
  const axis = new Vector3();
  const up = new Vector3(0, 1, 0);
  const tint = new Color(FIRE);
  return {
    sync(casts, preview, players) {
      const jobs: Array<{ x: number; z: number; tx: number; tz: number }> = [];
      for (const cast of casts) {
        if (cast.role !== "ember") continue;
        const caster = players.find((player) => player.id === cast.id);
        const cell = cast.cells[0];
        if (!caster || cell === undefined) continue;
        const center = cellCenter(cell);
        jobs.push({ x: caster.x, z: caster.z, tx: center.x, tz: center.z });
      }
      const me = players.find((player) => player.local);
      const cell = me?.role === "ember" ? preview[0] : undefined;
      if (me && cell !== undefined) {
        const center = cellCenter(cell);
        jobs.push({ x: me.x, z: me.z, tx: center.x, tz: center.z });
      }
      jobs.slice(0, 8).forEach((job, index) => {
        const dx = job.tx - job.x;
        const dz = job.tz - job.z;
        const len = Math.max(Math.hypot(dx, dz), 0.2);
        axis.set(dx / len, 0, dz / len);
        dummy.position.set(job.x + dx / 2, 0.35, job.z + dz / 2);
        dummy.quaternion.setFromUnitVectors(up, axis);
        dummy.scale.set(1, len, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        mesh.setColorAt(index, tint);
      });
      commit(mesh, Math.min(jobs.length, 8));
    },
  };
}

function createRings(scene: Object3D): {
  pulse: (x: number, z: number, color: number, radius: number) => void;
  step: (now: number) => void;
} {
  const mesh = new InstancedMesh(
    new RingGeometry(0.72, 0.9, 20),
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }),
    8,
  );
  mesh.geometry.rotateX(-Math.PI / 2);
  mesh.frustumCulled = false;
  mesh.count = 0;
  scene.add(mesh);
  const marks: Array<{ x: number; z: number; color: number; radius: number; until: number }> = [];
  const dummy = new Object3D();
  const tint = new Color();
  return {
    pulse(x, z, color, radius) {
      marks.push({ x, z, color, radius, until: performance.now() + 520 });
      if (marks.length > 8) marks.shift();
    },
    step(now) {
      let n = 0;
      for (let i = marks.length - 1; i >= 0; i -= 1) {
        const mark = marks[i];
        if (!mark || mark.until <= now) {
          marks.splice(i, 1);
          continue;
        }
        const life = (mark.until - now) / 520;
        dummy.position.set(mark.x, 0.18, mark.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(mark.radius * (1.15 - life));
        dummy.updateMatrix();
        mesh.setMatrixAt(n, dummy.matrix);
        mesh.setColorAt(n, tint.setHex(mark.color));
        n += 1;
      }
      commit(mesh, n);
    },
  };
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

function createTelegraph(scene: Object3D): { sync: (windup: WindupView | null) => void } {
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
  burst: (kind: Burst, x: number, y: number, z: number, bias?: { x: number; z: number }) => void,
  pulse: (x: number, z: number, color: number, radius: number) => void,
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
    if (event.kind === "handoff") {
      stop = Math.max(stop, HITSTOP_MS.handoff);
      pulse(event.x, event.z, INK, 1.8);
      burst("ink", event.x, 1.5, event.z);
    }
    if (event.kind === "shatter") {
      const dx = event.dx ?? 0;
      const dz = event.dz ?? 1;
      const len = Math.hypot(dx, dz) || 1;
      burst("debris", event.x, 0.6, event.z, { x: dx / len, z: dz / len });
    } else if (event.kind) burst(BURSTS[event.kind], event.x, event.kind === "handoff" ? 1.5 : event.amount > 0 ? 1 : 0.3, event.z);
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
  yaw = 0,
  sx = 1,
  sz = 1,
): void {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, yaw, 0);
  dummy.scale.set(sx, flick, sz);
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
