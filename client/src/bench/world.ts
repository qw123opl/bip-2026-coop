import { PARTICLE_CAP, GRID_SIZE, cellCenter } from "@bip/shared";
import {
  BoxGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  NoToneMapping,
  Object3D,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { placeCamera } from "./camera.ts";
import { SAND, SKY, lambert } from "../palette.ts";
import { createParticles } from "../particles.ts";
import { buildHumanoid, type ActorRig } from "./rig.ts";
import type { BenchSpec, MatKind, TexTier } from "./spec.ts";
import { detailTexture } from "./texture.ts";

type Kind = "player" | "minion" | "boss";

type Body = {
  rig: ActorRig;
  kind: Kind;
  tint: number;
  angle: number;
  radius: number;
  speed: number;
  x: number;
  z: number;
  scale: number;
  time: number;
  material: Material;
};

const PLAYER_TINTS = [0xffe2c4, 0xc9ebe3, 0xf6d2cf, 0xf3e7b0];
const MINION_SPOTS: readonly (readonly [number, number])[] = [
  [2.4, 1.7],
  [-2.4, 1.7],
  [2.3, -2.2],
  [-2.3, -2.2],
];

export type BenchWorld = {
  spec: () => BenchSpec;
  setSpec: (spec: BenchSpec) => void;
  update: (dt: number) => void;
  pixelHeight: () => number;
  overlap: () => boolean;
  census: () => { players: number; minions: number; bosses: number; particles: number };
  positions: () => { x: number; z: number }[];
  patch: () => number[];
  rendererInfo: () => { renderer: string; unmasked: string };
  resize: () => void;
};

export function createBench(
  canvas: HTMLCanvasElement,
  controls: { stick: HTMLElement; skills: HTMLElement },
  initial: BenchSpec,
): BenchWorld {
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
  addFloor(scene);

  const particles = createParticles(scene);
  seedParticles(particles.burst);
  const bodies = spawnBodies(scene, initial);
  let spec = { ...initial };
  const info = readRenderer(renderer);
  const top = new Vector3();
  const bottom = new Vector3();
  const sample = new Vector3();
  const projected = new Vector3();
  let emitAt = 0;
  resize();
  update(0.05);

  return {
    spec: () => ({ ...spec }),
    setSpec(next) {
      applySpec(next);
    },
    update,
    pixelHeight,
    overlap,
    census() {
      return {
        players: bodies.filter((body) => body.kind === "player").length,
        minions: bodies.filter((body) => body.kind === "minion").length,
        bosses: bodies.filter((body) => body.kind === "boss").length,
        particles: PARTICLE_CAP,
      };
    },
    positions() {
      return bodies.filter((body) => body.kind === "player").map((body) => ({ x: body.rig.mesh.position.x, z: body.rig.mesh.position.z }));
    },
    patch,
    rendererInfo: () => info,
    resize,
  };

  function update(dt: number): void {
    const step = Math.max(0, dt);
    for (const body of bodies) {
      body.time += step;
      if (body.kind === "player") {
        body.angle += step * body.speed;
        body.rig.mesh.position.set(Math.cos(body.angle) * body.radius, 0, Math.sin(body.angle) * body.radius);
        body.rig.mesh.rotation.y = -body.angle + Math.PI;
      }
      body.rig.pose(body.time, body.kind === "player" ? "walk" : "idle");
    }
    emitAt += step;
    if (emitAt >= 0.45) {
      emitAt = 0;
      seedParticles(particles.burst);
    }
    particles.step(step);
    renderer.render(scene, camera);
  }

  function applySpec(next: BenchSpec): void {
    const trisChanged = next.playerTris !== spec.playerTris;
    const lookChanged = next.material !== spec.material || next.texture !== spec.texture;
    const cameraChanged = next.camera !== spec.camera;
    spec = { ...next };
    if (trisChanged) {
      const geometry = buildHumanoid(spec.playerTris).geometry;
      for (const body of bodies) {
        if (body.kind === "player") body.rig.mesh.geometry = geometry;
      }
    }
    if (lookChanged) repaint(spec.material, spec.texture);
    if (cameraChanged || lookChanged || trisChanged) place();
  }

  function repaint(kind: MatKind, texture: TexTier): void {
    const map = detailTexture(texture);
    for (const body of bodies) {
      const next = makeMaterial(kind, map, body.tint);
      body.rig.mesh.material = next;
      body.material.dispose();
      body.material = next;
    }
  }

  function place(): void {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 1 || height < 1) return;
    placeCamera(camera, spec.camera, width / height);
  }

  function resize(): void {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 1 || height < 1) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    place();
  }

  function pixelHeight(): number {
    const player = bodies.find((body) => body.kind === "player");
    if (!player) return 0;
    player.rig.mesh.updateWorldMatrix(true, true);
    top.set(0, 0.16, 0).applyMatrix4(player.rig.head.matrixWorld);
    bottom.set(0, -0.06, 0.02).applyMatrix4(player.rig.foot.matrixWorld);
    const height = canvas.clientHeight;
    if (height < 1) return 0;
    return Math.abs(projectY(top, height) - projectY(bottom, height));
  }

  function projectY(point: Vector3, height: number): number {
    projected.copy(point).project(camera);
    return (1 - projected.y) * 0.5 * height;
  }

  function overlap(): boolean {
    const zones = [controls.stick.getBoundingClientRect(), controls.skills.getBoundingClientRect()];
    const view = canvas.getBoundingClientRect();
    if (view.width < 1 || view.height < 1) return false;
    for (const body of bodies) {
      body.rig.mesh.updateWorldMatrix(true, false);
      for (let y = 0; y <= 1.5; y += 0.3) {
        for (const x of [-0.28, 0, 0.28]) {
          sample.set(x, y, 0).applyMatrix4(body.rig.mesh.matrixWorld);
          projected.copy(sample).project(camera);
          if (projected.z < -1 || projected.z > 1) continue;
          const sx = (projected.x * 0.5 + 0.5) * view.width + view.left;
          const sy = (-projected.y * 0.5 + 0.5) * view.height + view.top;
          if (zones.some((zone) => sx >= zone.left && sx <= zone.right && sy >= zone.top && sy <= zone.bottom)) return true;
        }
      }
    }
    return false;
  }

  function patch(): number[] {
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const player = bodies.find((body) => body.kind === "player");
    if (!player || gl.drawingBufferWidth < 8 || gl.drawingBufferHeight < 8) return [];
    player.rig.mesh.updateWorldMatrix(true, true);
    sample.set(0, 0.9, 0).applyMatrix4(player.rig.mesh.matrixWorld);
    projected.copy(sample).project(camera);
    const x = Math.round((projected.x * 0.5 + 0.5) * gl.drawingBufferWidth);
    const y = Math.round((projected.y * 0.5 + 0.5) * gl.drawingBufferHeight);
    const size = 24;
    const left = Math.max(0, Math.min(gl.drawingBufferWidth - size, x - size / 2));
    const bottomPx = Math.max(0, Math.min(gl.drawingBufferHeight - size, y - size / 2));
    const pixels = new Uint8Array(size * size * 4);
    gl.readPixels(left, bottomPx, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return Array.from(pixels);
  }
}

function spawnBodies(scene: Scene, spec: BenchSpec): Body[] {
  const map = detailTexture(spec.texture);
  const bodies: Body[] = [];
  const players = buildHumanoid(spec.playerTris);
  const minions = buildHumanoid(4000);
  const boss = buildHumanoid(8000);
  for (let i = 0; i < 4; i += 1) {
    bodies.push(addBody(scene, players.spawn(makeMaterial(spec.material, map, PLAYER_TINTS[i] ?? 0xffffff)), {
      kind: "player",
      tint: PLAYER_TINTS[i] ?? 0xffffff,
      angle: Math.PI / 2 + (i * Math.PI) / 2,
      radius: 1.15,
      speed: 0.85,
      x: 0,
      z: 0,
      scale: 1,
    }));
  }
  MINION_SPOTS.forEach((spot, index) => {
    const tint = index % 2 === 0 ? 0xd7c4a4 : 0xc3b090;
    bodies.push(addBody(scene, minions.spawn(makeMaterial(spec.material, map, tint)), {
      kind: "minion",
      tint,
      angle: 0,
      radius: 0,
      speed: 0,
      x: spot[0],
      z: spot[1],
      scale: 0.55,
    }));
  });
  bodies.push(addBody(scene, boss.spawn(makeMaterial(spec.material, map, 0xb7a394)), {
    kind: "boss",
    tint: 0xb7a394,
    angle: 0,
    radius: 0,
    speed: 0,
    x: 0,
    z: 3.5,
    scale: 1.65,
  }));
  for (const body of bodies) {
    if (body.kind === "player") {
      body.rig.mesh.position.set(Math.cos(body.angle) * body.radius, 0, Math.sin(body.angle) * body.radius);
      body.rig.mesh.rotation.y = -body.angle + Math.PI;
    } else {
      body.rig.mesh.position.set(body.x, 0, body.z);
      body.rig.mesh.rotation.y = body.kind === "boss" ? Math.PI : body.x < 0 ? 0.4 : -0.4;
    }
    body.rig.pose(0, body.kind === "player" ? "walk" : "idle");
  }
  return bodies;
}

function addBody(
  scene: Scene,
  rig: ActorRig,
  init: Omit<Body, "rig" | "time" | "material">,
): Body {
  rig.mesh.scale.setScalar(init.scale);
  scene.add(rig.mesh);
  return { rig, time: 0, material: rig.mesh.material as Material, ...init };
}

function makeMaterial(kind: MatKind, map: ReturnType<typeof detailTexture>, tint: number): Material {
  if (kind === "standard") return new MeshStandardMaterial({ map, color: tint, metalness: 0, roughness: 1 });
  return new MeshLambertMaterial({ map, color: tint });
}

function addFloor(scene: Scene): void {
  const mesh = new InstancedMesh(new BoxGeometry(0.94, 0.1, 0.94), lambert(SAND), GRID_SIZE * GRID_SIZE);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  const dummy = new Object3D();
  for (let n = 0; n < GRID_SIZE * GRID_SIZE; n += 1) {
    const cell = cellCenter(n);
    dummy.position.set(cell.x, 0.08, cell.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(n, dummy.matrix);
  }
  scene.add(mesh);
}

function seedParticles(burst: (kind: "ink" | "spark" | "dust", x: number, y: number, z: number) => void): void {
  burst("ink", 0, 0.9, 0.4);
  burst("ink", 1.1, 0.7, -0.2);
  burst("spark", -0.6, 0.8, 0.8);
}

function readRenderer(renderer: WebGLRenderer): { renderer: string; unmasked: string } {
  const gl = renderer.getContext();
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const base = String(gl.getParameter(gl.RENDERER));
  if (!ext) return { renderer: base, unmasked: base };
  return { renderer: base, unmasked: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) };
}
