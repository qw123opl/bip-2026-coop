import { BoxGeometry, Color, InstancedMesh, MeshBasicMaterial, Object3D } from "three";
import { PARTICLE_CAP } from "@bip/shared";

export type Burst = "debris" | "spark" | "dust" | "flash" | "ink";

type Style = { colors: readonly number[]; count: number; speed: number; lift: number; life: number; size: number; gravity: number };

const STYLES: Record<Burst, Style> = {
  debris: { colors: [0x6f5f4e, 0x8a7a66, 0x4a433c], count: 4, speed: 1.6, lift: 3.2, life: 0.55, size: 0.12, gravity: 11 },
  spark: { colors: [0xff5a1f, 0xffd27a, 0xffb15a], count: 4, speed: 1.1, lift: 3.6, life: 0.4, size: 0.07, gravity: 4 },
  dust: { colors: [0xe4d5c0, 0xcbb892], count: 3, speed: 0.9, lift: 0.8, life: 0.5, size: 0.14, gravity: 0.5 },
  flash: { colors: [0xffffff, 0xfff3c4], count: 5, speed: 2.4, lift: 1.4, life: 0.25, size: 0.09, gravity: 2 },
  ink: { colors: [0x1a1408, 0x2a2118, 0x0e0c0a], count: 16, speed: 3.6, lift: 4.2, life: 1.1, size: 0.42, gravity: 7 },
};

const DUST_PUFF: Style = { colors: [0xe4d5c0, 0xcbb892], count: 1, speed: 0.35, lift: 0.5, life: 0.35, size: 0.12, gravity: 0 };
const MUD_DRIP: Style = { colors: [0x5a3a18, 0x6a4a22], count: 1, speed: 0.15, lift: 0.35, life: 0.7, size: 0.1, gravity: 4 };

/** A fixed ring of PARTICLE_CAP instanced cubes. New particles overwrite the oldest. */
export function createParticles(scene: Object3D): {
  burst: (kind: Burst, x: number, y: number, z: number, bias?: { x: number; z: number }) => void;
  puff: (x: number, z: number) => void;
  drip: (x: number, z: number) => void;
  step: (dt: number) => void;
} {
  const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: 0xffffff }), PARTICLE_CAP);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const px = new Float32Array(PARTICLE_CAP);
  const py = new Float32Array(PARTICLE_CAP);
  const pz = new Float32Array(PARTICLE_CAP);
  const vx = new Float32Array(PARTICLE_CAP);
  const vy = new Float32Array(PARTICLE_CAP);
  const vz = new Float32Array(PARTICLE_CAP);
  const age = new Float32Array(PARTICLE_CAP);
  const life = new Float32Array(PARTICLE_CAP);
  const size = new Float32Array(PARTICLE_CAP);
  const gravity = new Float32Array(PARTICLE_CAP);
  const dummy = new Object3D();
  const tint = new Color(0xffffff);
  let next = 0;
  for (let i = 0; i < PARTICLE_CAP; i += 1) mesh.setColorAt(i, tint);

  return {
    burst(kind, x, y, z, bias) {
      emit(STYLES[kind], x, y, z, bias);
    },
    puff(x, z) {
      emit(DUST_PUFF, x, 0.24, z);
    },
    drip(x, z) {
      emit(MUD_DRIP, x, 0.35, z);
    },
    step(dt) {
      for (let i = 0; i < PARTICLE_CAP; i += 1) {
        const alive = age[i] < life[i];
        if (alive) {
          age[i] += dt;
          vy[i] -= gravity[i] * dt;
          px[i] += vx[i] * dt;
          py[i] = Math.max(0.16, py[i] + vy[i] * dt);
          pz[i] += vz[i] * dt;
        }
        const scale = alive ? size[i] * Math.max(0, 1 - age[i] / life[i]) : 0;
        dummy.position.set(px[i], py[i], pz[i]);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };

  function emit(style: Style, x: number, y: number, z: number, bias?: { x: number; z: number }): void {
    for (let n = 0; n < style.count; n += 1) {
      const i = next;
      next = (next + 1) % PARTICLE_CAP;
      const angle = (n / style.count) * Math.PI * 2 + Math.random() * 1.2;
      const speed = style.speed * (0.6 + Math.random() * 0.7);
      px[i] = x;
      py[i] = y;
      pz[i] = z;
      if (bias) {
        const side = (n / style.count - 0.5) * 0.8;
        vx[i] = bias.x * speed + -bias.z * side;
        vz[i] = bias.z * speed + bias.x * side;
      } else {
        vx[i] = Math.sin(angle) * speed;
        vz[i] = Math.cos(angle) * speed;
      }
      vy[i] = style.lift * (0.7 + Math.random() * 0.5);
      age[i] = 0;
      life[i] = style.life * (0.8 + Math.random() * 0.4);
      size[i] = style.size;
      gravity[i] = style.gravity;
      tint.setHex(style.colors[n % style.colors.length] ?? 0xffffff);
      mesh.setColorAt(i, tint);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
