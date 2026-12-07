import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  DoubleSide,
  MeshLambertMaterial,
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { GRID_ORIGIN, GRID_SIZE, MAX_PLAYERS, PLAYER_COLORS } from "@bip/shared";
import type { RenderFrame } from "./net.ts";

const PITCH = (50 * Math.PI) / 180;
const BACKGROUND = 0x171b28;

type Avatar = {
  group: Group;
  body: MeshLambertMaterial;
  ring: Mesh;
  used: boolean;
};

const CELL_COUNT = GRID_SIZE * GRID_SIZE;
const GROUND = 0x8d877b;
const PIT = 0x12141c;
const WALL = 0xe7e1d6;
const PLANK = 0xc4a15a;
const FIRE = 0xff4d00;
const WHITE = 0xffffff;

export function createWorld(canvas: HTMLCanvasElement): {
  frame: (dt: number, view: RenderFrame) => void;
  dispose: () => void;
} {
  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.fog = new Fog(BACKGROUND, 24, 62);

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
  renderer.setClearColor(BACKGROUND, 1);

  const hemi = new HemisphereLight(0xd7e4ff, 0x6d5e4e, 0.9);
  const sun = new DirectionalLight(0xfff1d6, 1.3);
  sun.position.set(6, 16, 12);
  scene.add(hemi, sun);

  buildArena(scene);
  const terrain = createTerrain(scene);
  const boss = createBoss(scene);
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
      boss.sync(view.boss, camera);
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

function buildArena(scene: Scene): void {
  const floor = new Mesh(new BoxGeometry(16, 0.16, 16), new MeshLambertMaterial({ color: PIT }));
  floor.position.y = -0.78;

  const rimMat = new MeshLambertMaterial({ color: 0x5e584f });
  const outer = 16.7;
  const thick = 0.45;
  const edgeY = -0.55;
  for (const z of [-(outer / 2) + thick / 2, outer / 2 - thick / 2]) {
    const edge = new Mesh(new BoxGeometry(outer, 0.85, thick), rimMat);
    edge.position.set(0, edgeY, z);
    scene.add(edge);
  }
  for (const x of [-(outer / 2) + thick / 2, outer / 2 - thick / 2]) {
    const edge = new Mesh(new BoxGeometry(thick, 0.85, outer - thick * 2), rimMat);
    edge.position.set(x, edgeY, 0);
    scene.add(edge);
  }
  scene.add(floor);

  const postGeo = new BoxGeometry(0.55, 1.45, 0.55);
  const postMat = new MeshLambertMaterial({ color: 0x3f3b36 });
  for (const [x, z] of [
    [-7.55, -7.55],
    [7.55, -7.55],
    [-7.55, 7.55],
    [7.55, 7.55],
  ] as const) {
    const post = new Mesh(postGeo, postMat);
    post.position.set(x, 0.72, z);
    scene.add(post);
  }

  const rockMat = new MeshLambertMaterial({ color: 0x7a7368 });
  const rocks: Array<[number, number, number, number, number, number]> = [
    [11.5, 1.1, 4.5, 2.2, 1.1, 1.8],
    [-12, 2.2, -3, 1.6, 1.3, 1.6],
    [3.5, 2.8, -12.5, 2.4, 0.8, 1.5],
  ];
  for (const [x, y, z, w, h, d] of rocks) {
    const rock = new Mesh(new BoxGeometry(w, h, d), rockMat);
    rock.position.set(x, y, z);
    scene.add(rock);
  }
}

function createAvatars(scene: Scene): Avatar[] {
  const bodyGeo = new CapsuleGeometry(0.34, 0.7, 4, 8);
  const visorGeo = new BoxGeometry(0.28, 0.14, 0.12);
  const ringGeo = new TorusGeometry(0.55, 0.04, 6, 18);
  const avatars: Avatar[] = [];

  for (let i = 0; i < MAX_PLAYERS; i += 1) {
    const bodyMat = new MeshLambertMaterial({ color: PLAYER_COLORS[0] });
    const visorMat = new MeshLambertMaterial({ color: 0x1b1e28 });
    const body = new Mesh(bodyGeo, bodyMat);
    body.position.y = 0.69;
    const visor = new Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.98, 0.32);
    const ring = new Mesh(
      ringGeo,
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.045;
    ring.visible = false;
    const group = new Group();
    group.add(ring, body, visor);
    group.visible = false;
    scene.add(group);
    avatars.push({ group, body: bodyMat, ring, used: false });
  }
  return avatars;
}

function syncAvatars(avatars: Avatar[], players: RenderFrame["players"]): void {
  const byId = new Map<string, Avatar>();
  for (const avatar of avatars) {
    const id = avatar.group.userData.id as string | undefined;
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
      avatar.group.userData.id = player.id;
      avatar.group.visible = true;
    }
    const color = PLAYER_COLORS[player.color] ?? PLAYER_COLORS[0];
    avatar.body.color.setHex(color);
    const flashing = player.skill !== 0;
    avatar.body.emissive.setHex(flashing ? 0xfff6df : 0x000000);
    avatar.body.emissiveIntensity = flashing ? 0.55 : 0;
    const scale = flashing ? 1.12 : 1;
    avatar.group.scale.setScalar(scale);
    avatar.ring.visible = player.local;
    avatar.group.position.set(player.x, 0, player.z);
    avatar.group.rotation.y = player.yaw;
  }

  for (const avatar of avatars) {
    const id = avatar.group.userData.id as string | undefined;
    if (!avatar.used || !id || seen.has(id)) continue;
    avatar.used = false;
    avatar.group.visible = false;
    avatar.ring.visible = false;
    delete avatar.group.userData.id;
  }
}

function createTerrain(scene: Scene): { sync: (tiles: RenderFrame["tiles"], flashes: Map<number, number>, now: number) => void } {
  const ground = batch(new BoxGeometry(0.96, 0.16, 0.96), new MeshLambertMaterial({ color: WHITE }));
  const pit = batch(new BoxGeometry(0.98, 0.7, 0.98), new MeshLambertMaterial({ color: WHITE }));
  const wall = batch(new BoxGeometry(0.92, 1.15, 0.92), new MeshLambertMaterial({ color: WHITE }));
  const plank = batch(new BoxGeometry(0.68, 0.14, 0.68), new MeshLambertMaterial({ color: WHITE }));
  const fire = batch(new BoxGeometry(0.55, 0.7, 0.55), new MeshBasicMaterial({ color: WHITE }));
  scene.add(ground, pit, wall, plank, fire);
  const dummy = new Object3D();
  const tint = new Color();

  return {
    sync(tiles, flashes, now) {
      let groundN = 0;
      let pitN = 0;
      let wallN = 0;
      let plankN = 0;
      let fireN = 0;
      const count = Math.min(tiles.length, CELL_COUNT);
      for (let n = 0; n < count; n += 1) {
        const tile = tiles[n];
        const place = cellCenter(n);
        const lit = (flashes.get(n) ?? 0) > now;
        const pitTile = tile === 1 || tile === 3 || tile === 5 || tile === 6 || tile === 7 || tile === 8;
        const plankTile = tile === 3 || tile === 5 || tile === 7 || tile === 8;
        const fireTile = tile === 4 || tile === 5 || tile === 8;
        const blink = (tile === 6 || tile === 7 || tile === 8) && Math.floor(now / 140) % 2 === 0;
        if (tile === 0 || tile === 4) {
          stamp(ground, groundN, place.x, 0.08, place.z, lit ? WHITE : GROUND, dummy, tint);
          groundN += 1;
        }
        if (pitTile) {
          stamp(pit, pitN, place.x, -0.9, place.z, lit || blink ? WHITE : PIT, dummy, tint);
          pitN += 1;
        }
        if (tile === 2) {
          stamp(wall, wallN, place.x, 0.735, place.z, lit ? WHITE : WALL, dummy, tint);
          wallN += 1;
        }
        if (plankTile) {
          stamp(plank, plankN, place.x, 0.13, place.z, lit || blink ? WHITE : PLANK, dummy, tint);
          plankN += 1;
        }
        if (fireTile) {
          stamp(fire, fireN, place.x, tile === 5 || tile === 8 ? 0.55 : 0.51, place.z, lit ? WHITE : FIRE, dummy, tint);
          fireN += 1;
        }
      }
      commit(ground, groundN);
      commit(pit, pitN);
      commit(wall, wallN);
      commit(plank, plankN);
      commit(fire, fireN);
    },
  };
}

function createMinions(scene: Scene): { sync: (minions: RenderFrame["minions"]) => void } {
  const mesh = new InstancedMesh(
    new BoxGeometry(0.34, 0.86, 0.34),
    new MeshLambertMaterial({ color: 0xffffff }),
    4,
  );
  mesh.frustumCulled = false;
  scene.add(mesh);
  const dummy = new Object3D();
  const tint = new Color();
  return {
    sync(minions) {
      const count = Math.min(minions.length, 4);
      for (let index = 0; index < count; index += 1) {
        const minion = minions[index];
        if (!minion) continue;
        dummy.position.set(minion.x, 0.5, minion.z);
        dummy.rotation.set(0, minion.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        tint.setHex(0x8b5a2b);
        mesh.setColorAt(index, tint);
      }
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

function createBoss(scene: Scene): { sync: (boss: RenderFrame["boss"], camera: PerspectiveCamera) => void } {
  const bodyMat = new MeshLambertMaterial({ color: 0xb42323 });
  const body = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), bodyMat);
  body.position.y = 0.96;
  const bar = new Group();
  const back = new Mesh(
    new PlaneGeometry(1.8, 0.22),
    new MeshBasicMaterial({ color: 0xb42323, depthTest: false, depthWrite: false, side: DoubleSide }),
  );
  const front = new Mesh(
    new PlaneGeometry(1.8, 0.22),
    new MeshBasicMaterial({ color: 0x3ddc5c, depthTest: false, depthWrite: false, side: DoubleSide }),
  );
  back.renderOrder = 8;
  front.renderOrder = 9;
  bar.add(back, front);
  bar.position.y = 2.04;
  const group = new Group();
  group.add(body, bar);
  group.visible = false;
  scene.add(group);
  return {
    sync(boss, camera) {
      if (!boss?.alive) {
        group.visible = false;
        return;
      }
      group.visible = true;
      group.position.set(boss.x, 0, boss.z);
      body.rotation.y = boss.yaw;
      bodyMat.emissive.setHex(boss.flash ? 0xfff1c7 : 0x000000);
      bodyMat.emissiveIntensity = boss.flash ? 0.55 : 0;
      const ratio = boss.maxHp > 0 ? Math.max(0, Math.min(1, boss.hp / boss.maxHp)) : 0;
      front.scale.x = Math.max(ratio, 0.001);
      front.position.x = -0.9 * (1 - ratio);
      bar.quaternion.copy(camera.quaternion);
    },
  };
}

function createTelegraph(scene: Scene): { sync: (boss: RenderFrame["boss"]) => void } {
  const material = new MeshBasicMaterial({
    color: 0xffd23a,
    transparent: true,
    opacity: 0.55,
    depthTest: false,
    depthWrite: false,
  });
  const disc = new Mesh(new CircleGeometry(1, 40), material);
  const ring = new Mesh(new RingGeometry(0.86, 1, 40), material);
  disc.rotation.x = -Math.PI / 2;
  ring.rotation.x = -Math.PI / 2;
  disc.renderOrder = 6;
  ring.renderOrder = 7;
  const group = new Group();
  group.add(disc, ring);
  group.position.y = 0.25;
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
      material.color.setHex(strike ? 0xfff6ea : 0xffd23a);
      material.opacity = strike ? 0.8 : 0.55;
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
        point.set(item.x, 1.2, item.z).project(camera);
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

function noteFx(view: RenderFrame, flashes: Map<number, number>, floaters: ReturnType<typeof createFloaters>, now: number): void {
  for (const event of view.fx) {
    if (event.cell !== null) flashes.set(event.cell, now + 120);
    floaters.push(event.x, event.z, event.amount, event.heavy, now);
  }
  for (const [cell, until] of flashes) {
    if (until <= now) flashes.delete(cell);
  }
}

function batch(geometry: BoxGeometry, material: MeshLambertMaterial | MeshBasicMaterial): InstancedMesh {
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
  dummy: Object3D,
  tint: Color,
): void {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, 1, 1);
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
