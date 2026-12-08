import { PARTICLE_CAP } from "@bip/shared";
import { chromeGap, formatNum, summarize, toMarkdown, type BenchRow } from "./metrics.ts";
import { startRun, stepRun, type RunPhase } from "./matrix.ts";
import { CAMERAS, matrixCombos, type BenchSpec, type CamId, type TexTier, type TriTier } from "./spec.ts";
import { createBench, type BenchWorld } from "./world.ts";

const combos = matrixCombos();
const canvas = required(document.querySelector<HTMLCanvasElement>("#view"), "view");
const stick = required(document.querySelector<HTMLElement>("#stick"), "stick");
const skills = required(document.querySelector<HTMLElement>("#skills"), "skills");
const hint = required(document.querySelector<HTMLElement>("#turn-hint"), "turn hint");
const panel = required(document.querySelector<HTMLElement>("#panel"), "panel");
const toolbar = required(document.querySelector<HTMLElement>("#toolbar"), "toolbar");
const summary = required(document.querySelector<HTMLButtonElement>("#summary"), "summary");
const runChip = required(document.querySelector<HTMLElement>("#run-chip"), "run chip");
const iosHint = required(document.querySelector<HTMLElement>("#ios-hint"), "ios hint");

const portrait = window.innerHeight >= window.innerWidth;
const initial: BenchSpec = {
  playerTris: 4000,
  texture: 512,
  material: "lambert",
  camera: portrait ? "portrait" : "closeB",
};

const world = createBench(canvas, { stick, skills }, initial);
const recent: number[] = [];
let paused = false;
let run: RunPhase = { t: "idle" };
let rows: BenchRow[] = [];
let inflight: Promise<void> | null = null;
let finish: (() => void) | null = null;
let wake: WakeLockSentinel | null = null;
let lastHud = 0;
let last = performance.now();
let cameraChosen = false;

bindButtons();
syncButtons(initial);
paintHud();
void frame(performance.now());

window.__bench = {
  pause(on) {
    paused = on;
  },
  census: () => world.census(),
  positions: () => world.positions(),
  pixelHeight: () => world.pixelHeight(),
  patch: () => world.patch(),
  spec: () => world.spec(),
  markdown: () => document.querySelector("#result-md")?.textContent ?? "",
  run: () => begin(),
};

function frame(now: number): void {
  const frameMs = now - last;
  last = now;
  world.update(paused ? 0 : Math.min(frameMs / 1000, 0.05));
  if (frameMs > 0 && frameMs < 500) {
    recent.push(frameMs);
    if (recent.length > 40) recent.shift();
  }
  if (run.t === "warmup" || run.t === "measure") {
    const step = stepRun(run, now, frameMs, world.pixelHeight(), combos);
    run = step.phase;
    if (step.apply) {
      world.setSpec(step.apply);
      syncButtons(step.apply);
    }
    if (step.row) {
      rows.push(step.row);
      paintRows();
    }
    if (run.t === "done") {
      setLocked(false);
      void wake?.release().catch(() => undefined);
      wake = null;
      finish?.();
      finish = null;
      inflight = null;
    }
  }
  if (now - lastHud > 200) {
    lastHud = now;
    paintHud();
  }
  requestAnimationFrame(frame);
}

function begin(): Promise<void> {
  if (inflight) return inflight;
  rows = [];
  paintRows();
  const first = combos[0];
  if (!first) return Promise.resolve();
  world.setSpec(first);
  syncButtons(first);
  run = startRun(performance.now());
  setLocked(true);
  void keepAwake();
  inflight = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return inflight;
}

async function keepAwake(): Promise<void> {
  if (!("wakeLock" in navigator)) {
    setText("#wake", "常亮：沒有");
    return;
  }
  try {
    wake = await navigator.wakeLock.request("screen");
    setText("#wake", "常亮：已取得");
    wake.addEventListener("release", () => {
      if (run.t === "warmup" || run.t === "measure") setText("#wake", "常亮：已釋放");
    });
  } catch {
    setText("#wake", "常亮：沒有");
  }
}

function bindButtons(): void {
  summary.addEventListener("click", () => {
    const open = panel.hidden;
    panel.hidden = !open;
    summary.setAttribute("aria-expanded", open ? "true" : "false");
  });
  toolbar.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button");
    if (!button || button.disabled) return;
    if (button.id === "run-matrix") {
      void begin();
      return;
    }
    if (button.id === "copy-results") {
      void copyResults();
      return;
    }
    if (button.id === "go-fullscreen") {
      const request = document.documentElement.requestFullscreen;
      if (request) void request.call(document.documentElement).catch(() => undefined);
      return;
    }
    if (run.t === "warmup" || run.t === "measure") return;
    const next = { ...world.spec() };
    const tri = button.dataset.tri;
    const tex = button.dataset.tex;
    const mat = button.dataset.mat;
    const cam = button.dataset.cam;
    if (tri) next.playerTris = Number(tri) as TriTier;
    if (tex) next.texture = Number(tex) as TexTier;
    if (mat === "lambert" || mat === "standard") next.material = mat;
    if (cam) {
      next.camera = cam as CamId;
      cameraChosen = true;
    }
    world.setSpec(next);
    syncButtons(next);
    paintHud();
  });
  const onViewport = () => {
    syncLayout();
    world.resize();
  };
  window.addEventListener("resize", onViewport);
  window.visualViewport?.addEventListener("resize", onViewport);
  window.visualViewport?.addEventListener("scroll", onViewport);
  window.addEventListener("orientationchange", () => {
    requestAnimationFrame(() => requestAnimationFrame(onViewport));
  });
  document.addEventListener("fullscreenchange", paintHud);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (run.t === "warmup" || run.t === "measure")) void keepAwake();
  });
  syncLayout();
}

function syncButtons(spec: BenchSpec): void {
  press("[data-tri]", "tri", String(spec.playerTris));
  press("[data-tex]", "tex", String(spec.texture));
  press("[data-mat]", "mat", spec.material);
  press("[data-cam]", "cam", spec.camera);
}

function press(selector: string, key: string, value: string): void {
  for (const button of toolbar.querySelectorAll<HTMLButtonElement>(selector)) {
    const current = button.dataset[key] ?? "";
    button.setAttribute("aria-pressed", current === value ? "true" : "false");
  }
}

function setLocked(locked: boolean): void {
  toolbar.hidden = locked;
  runChip.hidden = !locked;
  for (const button of toolbar.querySelectorAll<HTMLButtonElement>("[data-tri], [data-tex], [data-mat], [data-cam], #run-matrix")) {
    button.disabled = locked;
  }
  const copy = document.querySelector<HTMLButtonElement>("#copy-results");
  if (copy) copy.disabled = rows.length === 0;
}

function paintRows(): void {
  const body = document.querySelector("#matrix tbody");
  if (!body) return;
  body.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const cell of [
      row.playerTris,
      row.texture,
      row.material,
      row.camera,
      formatNum(row.avgFps, 1),
      formatNum(row.low1, 1),
      formatNum(row.avgFrameMs, 2),
      formatNum(row.pixelHeight, 0),
    ]) {
      const td = document.createElement("td");
      td.textContent = String(cell);
      tr.append(td);
    }
    body.append(tr);
  }
  setText("#result-md", toMarkdown(rows));
  const copy = document.querySelector<HTMLButtonElement>("#copy-results");
  if (copy) copy.disabled = rows.length === 0;
}

async function copyResults(): Promise<void> {
  const text = document.querySelector("#result-md")?.textContent ?? "";
  if (!text) return;
  const area = document.createElement("textarea");
  area.value = text;
  document.body.append(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setText("#copy-state", "複製失敗");
      return;
    }
  }
  setText("#copy-state", "已複製");
}

function paintHud(): void {
  const live = recent.length > 0 ? summarize(recent).avgFps : 0;
  const phase = run.t === "warmup" || run.t === "measure" ? `${rows.length}/${combos.length} ${run.t === "warmup" ? "暖機" : "測量"}` : rows.length === combos.length ? "完成" : "待命";
  const fps = recent.length > 0 ? formatNum(live, 1) : "--";
  const pixels = formatNum(world.pixelHeight(), 0);
  const preset = CAMERAS.find((item) => item.id === world.spec().camera)?.label ?? world.spec().camera;
  summary.textContent = `FPS ${fps} · ${pixels}px · ${preset}`;
  runChip.textContent = `${rows.length}/${combos.length}`;
  setText("#progress", `矩陣 ${phase}`);
  setText("#live-fps", `即時 FPS ${fps}`);
  setText("#pixel-height", `角色像素高度 ${pixels}`);
  setText("#overlap", world.overlap() ? "角色與按鈕：重疊" : "角色與按鈕：不重疊");
  const census = world.census();
  setText("#census", `玩家 ${census.players} · 小怪 ${census.minions} · 頭目 ${census.bosses} · 粒子上限 ${census.particles}`);
  setText("#chrome-stats", chromeLine());
  setText("#device", deviceLine(world));
  if (PARTICLE_CAP !== census.particles) setText("#census", "粒子上限不符");
}

function chromeLine(): string {
  const visual = window.visualViewport?.height ?? window.innerHeight;
  const gap = chromeGap(window.innerHeight, visual, window.screen.height);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const full = document.fullscreenElement ? Math.round(visual) : null;
  return `inner ${Math.round(window.innerHeight)} · visual ${Math.round(visual)} · screen ${Math.round(window.screen.height)} · 網址列 ${Math.round(gap.innerMinusVisual)} · screen-visual ${Math.round(gap.screenMinusVisual)} · 主畫面 ${standalone ? "是" : "否"} · 全螢幕 ${full === null ? "尚未" : full}`;
}

function deviceLine(view: BenchWorld): string {
  const info = view.rendererInfo();
  return [
    navigator.userAgent,
    `devicePixelRatio ${window.devicePixelRatio}`,
    `畫面 ${window.innerWidth}×${window.innerHeight}`,
    `display-mode ${window.matchMedia("(display-mode: standalone)").matches ? "standalone" : "browser"}`,
    `WebGL ${info.unmasked}`,
    `RENDERER ${info.renderer}`,
  ].join("\n");
}

function syncLayout(): void {
  const view = window.visualViewport;
  const top = view?.offsetTop ?? 0;
  const left = view?.offsetLeft ?? 0;
  const height = view?.height ?? window.innerHeight;
  const width = view?.width ?? window.innerWidth;
  const root = document.documentElement;
  root.style.setProperty("--vv-top", `${top}px`);
  root.style.setProperty("--vv-left", `${left}px`);
  root.style.setProperty("--vv-h", `${height}px`);
  root.style.setProperty("--vv-w", `${width}px`);
  root.style.setProperty("--app-h", `${height}px`);
  hint.hidden = window.innerWidth > window.innerHeight;
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const iphone = /iPhone|iPad/.test(navigator.userAgent);
  iosHint.hidden = !iphone || standalone;
  if (cameraChosen || run.t === "warmup" || run.t === "measure") return;
  const nextCamera: CamId = window.innerWidth > window.innerHeight ? "closeB" : "portrait";
  if (world.spec().camera === nextCamera) return;
  const next = { ...world.spec(), camera: nextCamera };
  world.setSpec(next);
  syncButtons(next);
}

function setText(selector: string, text: string): void {
  const node = document.querySelector(selector);
  if (node) node.textContent = text;
}

function required<T>(value: T | null, name: string): T {
  if (value === null) throw new Error(`${name} missing`);
  return value;
}

declare global {
  interface Window {
    __bench: {
      pause: (on: boolean) => void;
      census: () => { players: number; minions: number; bosses: number; particles: number };
      positions: () => { x: number; z: number }[];
      pixelHeight: () => number;
      patch: () => number[];
      spec: () => BenchSpec;
      markdown: () => string;
      run: () => Promise<void>;
    };
  }
}
