import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Scene,
  SphereGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BAMBOO, DIRT, LANTERN, TILE_ROOF, VOID, WOOD, WOOD_DARK, basic, lambert } from "./palette.ts";

const lanternGlow = new MeshLambertMaterial({
  color: LANTERN,
  emissive: LANTERN,
  emissiveIntensity: 0.85,
});

export function buildScenery(scene: Scene): void {
  const dirt = new Mesh(new BoxGeometry(48, 0.4, 48), lambert(DIRT));
  dirt.position.y = -0.95;
  scene.add(dirt);

  const hole = new Mesh(new BoxGeometry(15.7, 0.5, 15.7), basic(VOID));
  hole.position.y = -1.05;
  scene.add(hole);

  const skirt = lambert(0xd7c8b2);
  for (const z of [-8.15, 8.15]) {
    const edge = new Mesh(new BoxGeometry(16.5, 0.95, 0.42), skirt);
    edge.position.set(0, -0.28, z);
    scene.add(edge);
  }
  for (const x of [-8.15, 8.15]) {
    const edge = new Mesh(new BoxGeometry(0.42, 0.95, 15.7), skirt);
    edge.position.set(x, -0.28, 0);
    scene.add(edge);
  }

  scene.add(buildGate(), buildLantern(-9.6, -1.5), buildLantern(9.7, 4.2));
  buildBamboo(scene);
}

function buildGate(): Group {
  const wood = lambert(WOOD);
  const dark = lambert(WOOD_DARK);
  const roof = lambert(TILE_ROOF);
  const group = new Group();
  const postGeo = new CylinderGeometry(0.16, 0.18, 2.4, 8);
  const left = new Mesh(postGeo, dark);
  left.position.set(-1.7, 1.2, 0);
  const right = new Mesh(postGeo, dark);
  right.position.set(1.7, 1.2, 0);
  const beam = new Mesh(new RoundedBoxGeometry(4.1, 0.28, 0.36, 2, 0.06), wood);
  beam.position.y = 2.45;
  const cap = new Mesh(new BoxGeometry(4.6, 0.16, 1.5), roof);
  cap.position.y = 2.7;
  const lip = new Mesh(new BoxGeometry(4.9, 0.1, 1.8), roof);
  lip.position.y = 2.58;
  group.add(left, right, beam, cap, lip);
  group.position.set(0, 0, -10.4);
  return group;
}

function buildLantern(x: number, z: number): Group {
  const stone = lambert(0xcfc3b0);
  const group = new Group();
  const foot = new Mesh(new CylinderGeometry(0.28, 0.34, 0.7, 8), stone);
  foot.position.y = 0.35;
  const house = new Mesh(new RoundedBoxGeometry(0.55, 0.62, 0.55, 2, 0.06), stone);
  house.position.y = 1.15;
  const glow = new Mesh(new BoxGeometry(0.18, 0.24, 0.18), lanternGlow);
  glow.position.y = 1.15;
  const cap = new Mesh(new ConeGeometry(0.4, 0.28, 4), stone);
  cap.position.y = 1.58;
  group.add(foot, house, glow, cap);
  group.position.set(x, 0, z);
  return group;
}

function buildBamboo(scene: Scene): void {
  const mesh = new InstancedMesh(new CylinderGeometry(0.06, 0.08, 2.2, 6), lambert(BAMBOO), 8);
  const dummy = new Object3D();
  const spots: Array<[number, number]> = [
    [-9.5, -4],
    [-9.3, -3.2],
    [-9.7, -4.7],
    [9.5, -6],
    [9.3, -5.3],
    [10.4, 2.2],
    [10.1, 2.9],
    [-10.6, 3.4],
  ];
  for (let index = 0; index < spots.length; index += 1) {
    const spot = spots[index];
    if (!spot) continue;
    dummy.position.set(spot[0], 1.1, spot[1]);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  }
  mesh.count = spots.length;
  scene.add(mesh);

  const leaf = new InstancedMesh(new SphereGeometry(0.28, 6, 5), lambert(0x3f6b45), 8);
  for (let index = 0; index < spots.length; index += 1) {
    const spot = spots[index];
    if (!spot) continue;
    dummy.position.set(spot[0], 2.25, spot[1]);
    dummy.scale.set(1, 0.7, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    leaf.setMatrixAt(index, dummy.matrix);
  }
  leaf.count = spots.length;
  scene.add(leaf);
}
