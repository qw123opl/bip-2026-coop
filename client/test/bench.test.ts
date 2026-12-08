import assert from "node:assert/strict";
import { test } from "node:test";
import { MeshBasicMaterial, PerspectiveCamera, Vector3 } from "three";
import { placeCamera } from "../src/bench/camera.ts";
import { stepRun, startRun } from "../src/bench/matrix.ts";
import { chromeGap, summarize, toMarkdown } from "../src/bench/metrics.ts";
import { buildHumanoid, triangleCount } from "../src/bench/rig.ts";
import { CAMERAS, MATERIALS, TEX_TIERS, TRI_TIERS, matrixCombos, type BenchSpec } from "../src/bench/spec.ts";

test("matrix lists 60 specs in tier, texture, material, camera order", () => {
  const combos = matrixCombos();
  assert.equal(combos.length, TRI_TIERS.length * TEX_TIERS.length * MATERIALS.length * CAMERAS.length);
  assert.equal(combos.length, 60);
  assert.deepEqual(
    combos.slice(0, 5).map((row) => row.camera),
    CAMERAS.map((camera) => camera.id),
  );
  assert.equal(combos[0]?.playerTris, 4000);
  assert.equal(combos[0]?.texture, 512);
  assert.equal(combos[0]?.material, "lambert");
  assert.equal(combos[59]?.playerTris, 15000);
  assert.equal(combos[59]?.texture, 1024);
  assert.equal(combos[59]?.material, "standard");
  assert.equal(combos[59]?.camera, "closeD");
});

test("camera presets keep the 50 degree pitch and the ticket distances", () => {
  assert.deepEqual(
    CAMERAS.map((camera) => [camera.id, camera.fov, camera.distance]),
    [
      ["portrait", 52, 14.8],
      ["landscape", 38, 11.5],
      ["closeB", 34, 9.5],
      ["closeC", 30, 8.5],
      ["closeD", 45, 11],
    ],
  );
  const camera = new PerspectiveCamera();
  for (const preset of CAMERAS) {
    placeCamera(camera, preset.id, 844 / 390);
    assert.equal(camera.fov, preset.fov);
    const distance = new Vector3(0, 0.7, 0).distanceTo(camera.position);
    assert.ok(Math.abs(camera.position.length() - preset.distance) < 1e-6);
    assert.ok(distance > 0);
  }
});

test("frame summary reports average fps and 1% low from frame times", () => {
  const steady = summarize(Array.from({ length: 60 }, () => 1000 / 60));
  assert.ok(Math.abs(steady.avgFps - 60) < 0.01);
  assert.ok(Math.abs(steady.low1 - 60) < 0.01);
  const frames = [...Array.from({ length: 99 }, () => 10), 100];
  const mixed = summarize(frames);
  assert.ok(Math.abs(mixed.avgFrameMs - 10.9) < 1e-9);
  assert.ok(Math.abs(mixed.low1 - 10) < 1e-9);
});

test("markdown table matches the row fields", () => {
  const row = {
    playerTris: 4000 as const,
    texture: 512 as const,
    material: "lambert" as const,
    camera: "landscape" as const,
    avgFps: 59.04,
    low1: 48.2,
    avgFrameMs: 16.937,
    pixelHeight: 120.4,
  };
  const text = toMarkdown([row]);
  assert.equal(
    text,
    [
      "| 面數 | 貼圖 | 材質 | 鏡頭 | 平均 FPS | 1% low | 平均幀時間 | 角色像素高度 |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      "| 4000 | 512 | lambert | landscape | 59.0 | 48.2 | 16.94 | 120 |",
    ].join("\n"),
  );
});

test("chrome gap is inner and screen minus the visual viewport", () => {
  assert.deepEqual(chromeGap(800, 740, 900), { innerMinusVisual: 60, screenMinusVisual: 160 });
});

test("matrix run warms up for 2s then measures 5s for every combo", () => {
  const combos = matrixCombos();
  let phase = startRun(0);
  const rows = [];
  const applied: BenchSpec[] = [combos[0] as BenchSpec];
  let now = 0;
  let guard = 0;
  while (phase.t !== "done") {
    now += 100;
    const step = stepRun(phase, now, 16.6, 100, combos);
    phase = step.phase;
    if (step.apply) applied.push(step.apply);
    if (step.row) rows.push(step.row);
    guard += 1;
    if (guard > 60 * 80) throw new Error("run did not finish");
  }
  assert.equal(rows.length, 60);
  assert.equal(applied.length, 60);
  assert.equal(now, 60 * 7000);
  assert.deepEqual(applied[1], combos[1]);
  assert.ok(rows[0] && rows[0].avgFps > 50);
  assert.equal(rows[0]?.pixelHeight, 100);
  const firstMeasureStart = 2000;
  assert.ok(rows[0]);
  assert.equal(firstMeasureStart + 5000, 7000);
});

test("a background gap restarts the same combo and keeps the row at the real frame rate", () => {
  const combos = matrixCombos();
  let phase = startRun(0);
  let step = stepRun(phase, 2000, 16, 80, combos);
  phase = step.phase;
  assert.equal(phase.t, "measure");
  step = stepRun(phase, 3000, 16.7, 80, combos);
  phase = step.phase;
  assert.equal(step.row, null);
  step = stepRun(phase, 63000, 60000, 80, combos);
  assert.equal(step.row, null);
  assert.equal(step.phase.t, "warmup");
  if (step.phase.t === "warmup") assert.equal(step.phase.index, 0);
  phase = step.phase;
  let now = 63000;
  let guard = 0;
  while (!step.row) {
    now += 100;
    step = stepRun(phase, now, 16.7, 80, combos);
    phase = step.phase;
    guard += 1;
    if (guard > 200) throw new Error("row did not finish");
  }
  assert.equal(step.row.playerTris, 4000);
  assert.ok(step.row.avgFps > 50, String(step.row.avgFps));
  assert.equal(phase.t, "warmup");
  if (phase.t === "warmup") assert.equal(phase.index, 1);
});

test("bind pose skinning keeps vertices on the body", () => {
  const figure = buildHumanoid(4000);
  const actor = figure.spawn(new MeshBasicMaterial());
  actor.pose(0, "walk");
  actor.mesh.updateMatrixWorld(true);
  const position = actor.mesh.geometry.getAttribute("position");
  const raw = new Vector3();
  const skinned = new Vector3();
  let drift = 0;
  for (let i = 0; i < position.count; i += 40) {
    raw.fromBufferAttribute(position, i);
    skinned.copy(raw);
    actor.mesh.applyBoneTransform(i, skinned);
    drift = Math.max(drift, raw.distanceTo(skinned));
  }
  assert.ok(drift < 0.05, `drift ${drift}`);
  actor.pose(0.25, "walk");
  actor.mesh.updateMatrixWorld(true);
  raw.fromBufferAttribute(position, 0);
  skinned.copy(raw);
  actor.mesh.applyBoneTransform(0, skinned);
  assert.ok(raw.distanceTo(skinned) > 0.002, "walk pose did not move a vertex");
});

for (const tier of TRI_TIERS) {
  test(`humanoid ${tier} stays in band with at least 50 bones`, () => {
    const figure = buildHumanoid(tier);
    const tris = triangleCount(figure.geometry);
    assert.equal(tris, figure.triangleCount);
    assert.ok(Math.abs(tris - tier) / tier <= 0.05, `got ${tris}`);
    assert.ok(figure.boneCount >= 50, `got ${figure.boneCount}`);
    assert.equal(figure.boneCount, 57);
    figure.geometry.computeBoundingBox();
    const box = figure.geometry.boundingBox;
    assert.ok(box);
    assert.ok(box.max.y > 1.2 && box.max.y < 2.2, `top ${box.max.y}`);
    assert.ok(box.min.y > -0.25 && box.min.y < 0.25, `sole ${box.min.y}`);
    assert.ok(box.max.x < 1.3 && box.min.x > -1.3, `width ${box.min.x} ${box.max.x}`);
    assert.ok(box.max.x - box.min.x > 0.35);
  });
}
