import {
  AIM_RANGE,
  ENEMY_CAP,
  GRID_SIZE,
  TICK_RATE,
  ROLE_LABEL,
  SKILL_LABEL,
  isPitTile,
  planCast,
  type AimPoint,
  type Role,
  type TileCode,
} from "@bip/shared";
import { createInput, type Aim } from "./input.ts";
import { createNet, hasResumeToken, type NetStatus, type RenderFrame } from "./net.ts";
import { ICONS } from "./icons.ts";
import { poseFrame } from "./poses.ts";
import { createWorld } from "./render.ts";
import { createSfx } from "./sfx.ts";

const SHAKE_KEY = "bip-shake";
const MUTE_KEY = "bip-mute";

const canvas = document.querySelector<HTMLCanvasElement>("#view");
const roomLabel = document.querySelector<HTMLButtonElement>("#room-label");
const countLabel = document.querySelector<HTMLElement>("#count-label");
const comboLabel = document.querySelector<HTMLElement>("#combo-label");
const riftLabel = document.querySelector<HTMLElement>("#rift-label");
const roleLabel = document.querySelector<HTMLElement>("#role-label");
const banner = document.querySelector<HTMLElement>("#banner");
const toast = document.querySelector<HTMLElement>("#toast");
const victoryPanel = document.querySelector<HTMLElement>("#victory");
const victoryTime = document.querySelector<HTMLElement>("#victory-time");
const restartButton = document.querySelector<HTMLButtonElement>("#restart");
const hint = document.querySelector<HTMLElement>("#hint");
const shakeToggle = document.querySelector<HTMLButtonElement>("#shake-toggle");
const muteToggle = document.querySelector<HTMLButtonElement>("#mute-toggle");

if (
  !canvas ||
  !roomLabel ||
  !countLabel ||
  !comboLabel ||
  !riftLabel ||
  !banner ||
  !toast ||
  !victoryPanel ||
  !victoryTime ||
  !restartButton ||
  !hint ||
  !shakeToggle ||
  !muteToggle
) {
  throw new Error("missing HUD elements");
}

const view = canvas;
const roomButton = roomLabel;
const countText = countLabel;
const comboText = comboLabel;
const riftText = riftLabel;
const toastEl = toast;
const victoryEl = victoryPanel;
const victoryTimeEl = victoryTime;
const bannerEl = banner;
const hintEl = hint;
const shakeButton = shakeToggle;
const muteButton = muteToggle;

const drive = new URLSearchParams(location.search).has("drive");
const driveMove = { x: 0, z: 0 };
const rawRoom = new URLSearchParams(location.search).get("room");
const requestedRoom = rawRoom && rawRoom.trim() ? rawRoom.trim() : undefined;

let lastStatus: NetStatus = {
  room: requestedRoom ?? null,
  count: 0,
  phase: "connecting",
  banner: null,
};

const world = createWorld(view);
const sfx = createSfx();
const pageAbort = new AbortController();
syncViewport();
window.addEventListener("resize", syncViewport, { signal: pageAbort.signal });
window.visualViewport?.addEventListener("resize", syncViewport, { signal: pageAbort.signal });
window.visualViewport?.addEventListener("scroll", syncViewport, { signal: pageAbort.signal });
window.addEventListener(
  "orientationchange",
  () => {
    requestAnimationFrame(() => requestAnimationFrame(syncViewport));
  },
  { signal: pageAbort.signal },
);
let reducedShake = readSetting(SHAKE_KEY) === "0";
let muted = readSetting(MUTE_KEY) === "1";
world.setReducedShake(reducedShake);
sfx.setMuted(muted);
paintToggles();
window.addEventListener("pointerdown", sfx.unlock, { capture: true, signal: pageAbort.signal });
window.addEventListener("keydown", sfx.unlock, { capture: true, signal: pageAbort.signal });
shakeButton.addEventListener(
  "click",
  () => {
    reducedShake = !reducedShake;
    writeSetting(SHAKE_KEY, reducedShake ? "0" : "1");
    world.setReducedShake(reducedShake);
    paintToggles();
  },
  { signal: pageAbort.signal },
);
muteButton.addEventListener(
  "click",
  () => {
    muted = !muted;
    writeSetting(MUTE_KEY, muted ? "1" : "0");
    sfx.setMuted(muted);
    paintToggles();
  },
  { signal: pageAbort.signal },
);
const picker = document.querySelector<HTMLElement>("#role-picker");
const skillButton = document.querySelector<HTMLButtonElement>('.skill[data-slot="1"]');
const roleSwitch = document.querySelector<HTMLElement>("#role-switch");
let net: ReturnType<typeof createNet> | null = null;
let shownRole: Role | null = null;

for (const role of ["shatter", "ember", "builder"] as const) {
  const glyph = document.querySelector(`#role-switch button[data-role="${role}"] .glyph`);
  if (glyph) glyph.innerHTML = ICONS[role];
  const pick = document.querySelector(`#role-${role} .glyph`);
  if (pick) pick.innerHTML = ICONS[role];
}
let input: ReturnType<typeof createInput> | null = null;

const poseId = new URLSearchParams(location.search).get("pose");
const queriedRole = roleFromQuery();
if (poseId || new URLSearchParams(location.search).has("bare")) document.body.classList.add("bare");
if (!picker || !skillButton) throw new Error("missing role picker");
if (poseId) {
  if (picker) picker.hidden = true;
} else if (hasResumeToken() || queriedRole) begin(queriedRole ?? "shatter");
else {
  for (const role of ["shatter", "ember", "builder"] as const) {
    document.getElementById(`role-${role}`)?.addEventListener("click", () => begin(role));
  }
}

restartButton.addEventListener("click", () => {
  net?.restart();
});

roomButton.addEventListener("click", () => {
  const share = location.href;
  navigator.clipboard?.writeText(share).then(
    () => {
      roomButton.textContent = "已複製網址";
      window.setTimeout(() => updateHud(lastStatus), 900);
    },
    () => undefined,
  );
});

updateHud(lastStatus);

let hintTimer = 0;
hintTimer = window.setTimeout(hideHint, 6000);
let frameId = 0;
let last = performance.now();
let latest: RenderFrame | null = null;
const NO_CELLS: readonly number[] = [];
const windingFrame = new Uint32Array(ENEMY_CAP * 4);
let toastUntil = 0;
let cueFrame = 1;
let bossWinding = false;

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const stickMove = input?.getMove() ?? { x: 0, z: 0 };
  const move = drive && (driveMove.x !== 0 || driveMove.z !== 0) ? driveMove : stickMove;
  if (move.x !== 0 || move.z !== 0) hideHint();
  if (poseId) {
    const posed = poseFrame(poseId, now);
    world.setSilhouette(posed.silhouette);
    world.frame(dt, posed.frame, posed.preview);
    frameId = requestAnimationFrame(frame);
    return;
  }
  net?.tick(dt, move);
  const view = net?.sample(now, dt) ?? blankFrame(queriedRole ?? "shatter");
  latest = view;
  paintSkill(view);
  comboText.textContent = `連攜 ${view.combos}`;
  const sealed = view.rifts.filter((rift) => rift.sealed).length;
  riftText.textContent = `裂口 ${sealed}/${view.rifts.length}`;
  victoryEl.hidden = view.victory === null;
  if (view.victory) victoryTimeEl.textContent = `用時 ${view.victory.seconds} 秒`;
  if (view.fx.some((event) => event.kind === "soft")) {
    toastEl.hidden = false;
    toastEl.textContent = "不夠硬";
    toastUntil = now + 1400;
  } else if (now > toastUntil) {
    toastEl.hidden = true;
  }
  if (drive) publishDrive(view);
  playCues(view);
  world.frame(dt, view, previewCells(view));
  frameId = requestAnimationFrame(frame);
}

frameId = requestAnimationFrame(frame);

import.meta.hot?.dispose(() => {
  cancelAnimationFrame(frameId);
  window.clearTimeout(hintTimer);
  pageAbort.abort();
  input?.destroy();
  net?.close();
  world.dispose();
});

function localPlayer(frameView: RenderFrame): RenderFrame["players"][number] | null {
  return frameView.players.find((player) => player.local) ?? null;
}

/** A stick aim reaches AIM_RANGE at full tilt. A screen aim is the ground under that pixel now. */
function aimPoint(aim: Aim | null): AimPoint | null {
  if (!aim) return null;
  if (aim.kind === "screen") return world.groundAt(aim.sx, aim.sy);
  const me = latest ? localPlayer(latest) : null;
  return me ? { x: me.x + aim.x * AIM_RANGE, z: me.z + aim.z * AIM_RANGE } : null;
}

function previewCells(frameView: RenderFrame): readonly number[] {
  const aim = input?.getAim() ?? null;
  if (!aim || (aim.kind === "screen" && frameView.self.cd > 0)) return NO_CELLS;
  const me = localPlayer(frameView);
  const target = aimPoint(aim);
  if (!me || !target) return NO_CELLS;
  return planCast(me.role, me.x, me.z, me.yaw, target, (index) => isPitTile(frameView.tiles[index])).cells;
}

function playCues(frameView: RenderFrame): void {
  let hit = 0;
  let combo = false;
  for (const event of frameView.fx) {
    if (event.kind === "slam" || event.kind === "lava" || event.kind === "funnel") combo = true;
    if (event.amount <= 0) continue;
    hit = Math.max(hit, event.heavy || event.kind === "pit" ? 2 : 1);
  }
  if (combo) sfx.combo();
  if (hit === 2) sfx.heavyHit();
  else if (hit === 1) sfx.hit();

  let fresh = false;
  const boss = frameView.boss;
  const bossNow = !!boss?.alive && boss.windup?.phase === "windup";
  if (bossNow && !bossWinding) fresh = true;
  bossWinding = bossNow;
  for (const minion of frameView.minions) {
    if (minion.windup?.phase !== "windup" || minion.id < 0 || minion.id >= windingFrame.length) continue;
    if (windingFrame[minion.id] !== cueFrame - 1) fresh = true;
    windingFrame[minion.id] = cueFrame;
  }
  cueFrame += 1;
  if (fresh) sfx.telegraph();
}

function paintToggles(): void {
  shakeButton.setAttribute("aria-pressed", reducedShake ? "false" : "true");
  muteButton.setAttribute("aria-pressed", muted ? "false" : "true");
}

function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked. The toggle still applies for this page.
  }
}

function updateHud(status: NetStatus): void {
  lastStatus = status;
  if (status.room) {
    const url = new URL(location.href);
    if (url.searchParams.get("room") !== status.room) {
      url.searchParams.set("room", status.room);
      history.replaceState(null, "", url);
    }
    roomButton.textContent = `房間 ${status.room}`;
  } else if (status.phase === "connecting") {
    roomButton.textContent = "連線中…";
  } else if (status.phase === "rejected") {
    roomButton.textContent = "無法加入";
  } else {
    roomButton.textContent = "重新連線…";
  }
  countText.textContent = status.phase === "live" ? `${status.count}/4` : "";
  if (status.banner) {
    bannerEl.hidden = false;
    bannerEl.textContent = status.banner;
  } else {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
  }
}

function begin(role: Role): void {
  if (net || !picker || !skillButton) return;
  picker.hidden = true;
  if (roleSwitch) roleSwitch.hidden = false;
  net = createNet({
    url: websocketUrl(),
    room: requestedRoom,
    role,
    onStatus: updateHud,
  });
  input = createInput({
    view,
    canCast: () => (net?.cooldown() ?? 0) <= 0,
    onCast: (aim) => {
      hideHint();
      sfx.cast();
      const target = aimPoint(aim);
      if (target) net?.skill(1, target.x, target.z);
      else net?.skill(1);
    },
  });
  for (const button of roleSwitch?.querySelectorAll<HTMLButtonElement>("button") ?? []) {
    button.addEventListener("click", () => {
      const next = button.dataset.role;
      if (next !== "shatter" && next !== "ember" && next !== "builder") return;
      hideHint();
      net?.switchRole(next);
    });
  }
}

function paintSkill(view: RenderFrame): void {
  if (!skillButton) return;
  const cooling = view.self.cd > 0;
  skillButton.classList.toggle("cooling", cooling);
  const cd = skillButton.querySelector(".cd");
  if (cd) cd.textContent = cooling ? (Math.ceil((view.self.cd * 10) / TICK_RATE) / 10).toFixed(1) : "";
  if (shownRole !== view.self.role) {
    shownRole = view.self.role;
    const glyph = skillButton.querySelector(".glyph");
    if (glyph) glyph.innerHTML = ICONS[view.self.role];
    skillButton.setAttribute("aria-label", SKILL_LABEL[view.self.role]);
    if (roleLabel) roleLabel.textContent = `${ROLE_LABEL[view.self.role]} · ${SKILL_LABEL[view.self.role]}`;
  }
  for (const button of roleSwitch?.querySelectorAll<HTMLButtonElement>("button") ?? []) {
    button.setAttribute("aria-pressed", button.dataset.role === view.self.role ? "true" : "false");
  }
}

const openTiles: TileCode[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => 0);

function blankFrame(role: Role): RenderFrame {
  return {
    players: [],
    tiles: openTiles,
    boss: null,
    minions: [],
    casts: [],
    fx: [],
    impact: 0,
    combos: 0,
    rifts: [],
    pure: [],
    warn: [],
    victory: null,
    rise: openTiles.map(() => 1),
    heat: openTiles.map(() => 0),
    self: { role, cd: 0 },
  };
}

function publishDrive(frameView: RenderFrame): void {
  driveFrame.players = frameView.players.map((player) => ({
    x: player.x,
    z: player.z,
    role: player.role,
    local: player.local,
  }));
  driveFrame.minions = frameView.minions.map((minion) => ({
    id: minion.id,
    x: minion.x,
    z: minion.z,
    yaw: minion.yaw,
    kind: minion.kind,
    pose: minion.pose,
  }));
  driveFrame.tiles = frameView.tiles;
  driveFrame.combos = frameView.combos;
  driveFrame.rifts = frameView.rifts;
  driveFrame.pure = frameView.pure;
  driveFrame.warn = frameView.warn;
  driveFrame.victory = frameView.victory;
  driveFrame.boss = frameView.boss ? { x: frameView.boss.x, z: frameView.boss.z, alive: frameView.boss.alive } : null;
  driveFrame.fx = frameView.fx.map((event) => event.kind ?? "");
  for (const kind of driveFrame.fx) {
    if (
      (kind === "slam" ||
        kind === "lava" ||
        kind === "funnel" ||
        kind === "handoff" ||
        kind === "soft" ||
        kind === "seal" ||
        kind === "mud" ||
        kind === "ash" ||
        kind === "victory") &&
      !driveFrame.seen.includes(kind)
    ) {
      driveFrame.seen.push(kind);
    }
  }
}

const driveFrame = {
  players: [] as Array<{ x: number; z: number; role: string; local: boolean }>,
  minions: [] as Array<{ id: number; x: number; z: number; yaw: number; kind: string; pose: string }>,
  tiles: [] as RenderFrame["tiles"],
  combos: 0,
  rifts: [] as RenderFrame["rifts"],
  pure: [] as number[],
  warn: [] as number[],
  victory: null as RenderFrame["victory"],
  boss: null as { x: number; z: number; alive: boolean } | null,
  fx: [] as string[],
  seen: [] as string[],
};

if (drive) {
  Object.assign(window, {
    __bip: driveFrame,
    __bipMove(x: number, z: number) {
      driveMove.x = x;
      driveMove.z = z;
    },
    __bipCast(x: number, z: number) {
      net?.skill(1, x, z);
    },
    __bipRole(role: Role) {
      net?.switchRole(role);
    },
  });
}

function syncViewport(): void {
  const view = window.visualViewport;
  const root = document.documentElement;
  root.style.setProperty("--vv-top", `${view?.offsetTop ?? 0}px`);
  root.style.setProperty("--vv-left", `${view?.offsetLeft ?? 0}px`);
  root.style.setProperty("--vv-w", `${view?.width ?? window.innerWidth}px`);
  root.style.setProperty("--vv-h", `${view?.height ?? window.innerHeight}px`);
}

function roleFromQuery(): Role | null {
  const value = new URLSearchParams(location.search).get("role");
  if (value === "shatter" || value === "ember" || value === "builder") return value;
  return null;
}

function hideHint(): void {
  hintEl.classList.add("hidden");
  window.clearTimeout(hintTimer);
}

function websocketUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/ws`;
}
