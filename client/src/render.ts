import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { MAX_PLAYERS, PLAYER_COLORS } from "@bip/shared";
import type { RenderPlayer } from "./net.ts";

const PITCH = (50 * Math.PI) / 180;
const BACKGROUND = 0x171b28;

type Avatar = {
  group: Group;
  body: MeshLambertMaterial;
  ring: Mesh;
  used: boolean;
};

/**
 * Mobile budget for this skeleton: Lambert materials, no shadow map, no
 * postprocessing, shared geometries, and a device-pixel-ratio cap. Later
 * effects should stay inside this frame instead of turning those back on
 * for every object.
 */
export function createWorld(canvas: HTMLCanvasElement): {
  frame: (dt: number, players: RenderPlayer[]) => void;
  dispose: () => void;
} {
  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.fog = new Fog(BACKGROUND, 24, 62);

  const camera = new PerspectiveCamera(38, 1, 0.1, 200);
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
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
  const avatars = createAvatars(scene);

  const desired = new Vector3();
  const look = new Vector3();
  let followId: string | null = null;
  let hasFramed = false;
  let viewW = 0;
  let viewH = 0;
  const abort = new AbortController();

  resize();
  window.addEventListener("resize", resize, { signal: abort.signal });
  window.visualViewport?.addEventListener("resize", resize, { signal: abort.signal });

  return {
    frame(dt, players) {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width !== viewW || height !== viewH) {
        viewW = width;
        viewH = height;
        resize();
      }
      syncAvatars(avatars, players);
      const me = players.find((player) => player.local);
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
        camera.position.copy(desired);
        hasFramed = true;
        followId = nextFollow;
      } else {
        camera.position.lerp(desired, 1 - Math.exp(-8 * dt));
      }
      camera.lookAt(look);
      renderer.render(scene, camera);
    },
    dispose() {
      abort.abort();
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
  const top = new Mesh(
    new BoxGeometry(16, 0.32, 16),
    new MeshLambertMaterial({ color: 0xffffff, map: makeGridTexture() }),
  );
  top.position.y = -0.16;

  const rim = new Mesh(new BoxGeometry(16.7, 0.85, 16.7), new MeshLambertMaterial({ color: 0x5e584f }));
  rim.position.y = -0.55;

  const shadow = new Mesh(
    new CircleGeometry(12, 40),
    new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.7;

  scene.add(rim, top, shadow);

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
  const shadowGeo = new CircleGeometry(0.46, 14);
  const ringGeo = new TorusGeometry(0.55, 0.04, 6, 18);
  const avatars: Avatar[] = [];

  for (let i = 0; i < MAX_PLAYERS; i += 1) {
    const bodyMat = new MeshLambertMaterial({ color: PLAYER_COLORS[0] });
    const visorMat = new MeshLambertMaterial({ color: 0x1b1e28 });
    const body = new Mesh(bodyGeo, bodyMat);
    body.position.y = 0.69;
    const visor = new Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.98, 0.32);
    const blob = new Mesh(
      shadowGeo,
      new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.02;
    const ring = new Mesh(
      ringGeo,
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.045;
    ring.visible = false;
    const group = new Group();
    group.add(blob, ring, body, visor);
    group.visible = false;
    scene.add(group);
    avatars.push({ group, body: bodyMat, ring, used: false });
  }
  return avatars;
}

function syncAvatars(avatars: Avatar[], players: RenderPlayer[]): void {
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

function makeGridTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (!context) {
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }
  context.fillStyle = "#8d877b";
  context.fillRect(0, 0, 256, 256);
  context.strokeStyle = "rgba(48, 44, 38, 0.45)";
  context.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    context.beginPath();
    context.moveTo(i, 0);
    context.lineTo(i, 256);
    context.moveTo(0, i);
    context.lineTo(256, i);
    context.stroke();
  }
  context.strokeStyle = "rgba(48, 44, 38, 0.8)";
  context.lineWidth = 8;
  context.strokeRect(4, 4, 248, 248);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
