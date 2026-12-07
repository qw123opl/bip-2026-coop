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
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GRID_ORIGIN, GRID_SIZE, MAX_PLAYERS } from "@bip/shared";
import type { RenderFrame } from "./net.ts";
import {
  FIRE,
  FIRE_CORE,
  INK,
  RIM_FLASH,
  SKY,
  VOID,
  WALL,
  WALL_LIT,
  WOOD,
  YELLOW,
  YELLOW_HOT,
  basic,
  lambert,
} from "./palette.ts";
import { createBoss, createHero, createMinion, type Hero } from "./figures.ts";
import { buildScenery } from "./scenery.ts";

const PITCH = (50 * Math.PI) / 180;
const CELL_COUNT = GRID_SIZE * GRID_SIZE;
const FLOOR_Y = 0.19;

type Avatar = {
  hero: Hero;
  used: boolean;
};

export function createWorld(canvas: HTMLCanvasElement): {
  frame: (dt: number, view: RenderFrame) => void;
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
  const boss = createBoss();
  boss.group.visible = false;
  scene.add(boss.group);
  const minions = createMinions(scene);
  const telegraph = createTelegraph(scene);
  const avatars = createAvatars(scene);
  const floaters = createFloaters();
  const flashes = new Map<number, number>();

  const desired = new Vector3();
  const look = new Vector3();
  const base = new Vector3();
  let followId: string | null = null;
  let hasFramed = false;
  let shakeUntil = 0;
  let viewW = 0;
  let viewH = 0;
  const abort = new AbortController();

  resize();
  window.addEventListener("resize", resize, { signal: abort.signal });
  window.visualViewport?.addEventListener("resize", resize, { signal: abort.signal });

  return {
    frame(dt, view) {
      const now = performance.now();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width !== viewW || height !== viewH) {
        viewW = width;
        viewH = height;
        resize();
      }
      noteFx(view, flashes, floaters, now);
      if (view.shake) shakeUntil = now + 150;
      terrain.sync(view.tiles, flashes, now);
      syncBoss(boss, view.boss, camera);
      minions.sync(view.minions);
      telegraph.sync(view.boss);
      syncAvatars(avatars, view.players);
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
        base.lerp(desired, 1 - Math.exp(-8 * dt));
      }
      camera.position.copy(base);
      const shake = Math.max(0, shakeUntil - now) / 150;
      if (shake > 0) {
        camera.position.x += Math.sin(now * 0.045) * 0.12 * shake;
        camera.position.z += Math.cos(now * 0.037) * 0.12 * shake;
      }
      camera.lookAt(look);
      floaters.layout(camera, width, height, now);
      renderer.render(scene, camera);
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
  sync: (tiles: RenderFrame["tiles"], flashes: Map<number, number>, now: number) => void;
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
  scene.add(cap, wall, plank, well, pitFloor, rim, fireOuter, fireCore);
  const dummy = new Object3D();
  const tint = new Color();

  return {
    sync(tiles, flashes, now) {
      let capN = 0;
      let wallN = 0;
      let plankN = 0;
      let wellN = 0;
      let pitN = 0;
      let rimN = 0;
      let fireN = 0;
      const blink = Math.floor(now / 140) % 2 === 0;
      const count = Math.min(tiles.length, CELL_COUNT);
      for (let n = 0; n < count; n += 1) {
        const tile = tiles[n];
        const place = cellCenter(n);
        const lit = (flashes.get(n) ?? 0) > now;
        const pitTile = tile === 1 || tile === 3 || tile === 5 || tile === 6 || tile === 7 || tile === 8;
        const plankTile = tile === 3 || tile === 5 || tile === 7 || tile === 8;
        const fireTile = tile === 4 || tile === 5 || tile === 8;
        const warn = tile === 6 || tile === 7 || tile === 8;
        if (tile === 0 || tile === 4) {
          stamp(cap, capN, place.x, 0.08, place.z, lit ? 0xf6f1e8 : 0xe4d5c0, 1, dummy, tint);
          capN += 1;
        }
        if (tile === 2) {
          stamp(wall, wallN, place.x, 0.58, place.z, lit ? WALL_LIT : WALL, 1, dummy, tint);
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
          stamp(fireCore, fireN, place.x, y + 0.06, place.z, FIRE_CORE, flick, dummy, tint);
          fireN += 1;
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

function createMinions(scene: Scene): { sync: (minions: RenderFrame["minions"]) => void } {
  const proto = createMinion();
  const batches = proto.children.flatMap((child) => {
    if (!(child instanceof Mesh)) return [];
    const mesh = new InstancedMesh(child.geometry, child.material, 4);
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    return [mesh];
  });
  const dummy = new Object3D();
  return {
    sync(minions) {
      const count = Math.min(minions.length, 4);
      for (const mesh of batches) {
        for (let index = 0; index < count; index += 1) {
          const minion = minions[index];
          if (!minion) continue;
          dummy.position.set(minion.x, FLOOR_Y, minion.z);
          dummy.rotation.set(0, minion.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
        }
        mesh.count = count;
        mesh.visible = count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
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

function createTelegraph(scene: Scene): { sync: (boss: RenderFrame["boss"]) => void } {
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
    sync(boss) {
      const windup = boss?.alive ? boss.windup : null;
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
  push: (x: number, z: number, amount: number, heavy: boolean, now: number) => void;
  layout: (camera: PerspectiveCamera, width: number, height: number, now: number) => void;
  clear: () => void;
} {
  const layer = document.querySelector<HTMLElement>("#floaters");
  const items: Array<{ el: HTMLElement; x: number; z: number; born: number }> = [];
  const point = new Vector3();
  return {
    push(x, z, amount, heavy, now) {
      if (!layer || amount <= 0) return;
      while (items.length >= 8) items.shift()?.el.remove();
      const el = document.createElement("div");
      el.className = heavy ? "floater heavy" : "floater tick";
      el.textContent = String(amount);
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

function noteFx(
  view: RenderFrame,
  flashes: Map<number, number>,
  floaters: ReturnType<typeof createFloaters>,
  now: number,
): void {
  for (const event of view.fx) {
    if (event.cell !== null) flashes.set(event.cell, now + 120);
    floaters.push(event.x, event.z, event.amount, event.heavy, now);
  }
  for (const [cell, until] of flashes) {
    if (until <= now) flashes.delete(cell);
  }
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
