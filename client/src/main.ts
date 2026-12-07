import { GRID_SIZE, TICK_RATE, type Role, type TileCode } from "@bip/shared";
import { createInput } from "./input.ts";
import { createNet, hasResumeToken, type NetStatus, type RenderFrame } from "./net.ts";
import { ICONS } from "./icons.ts";
import { createWorld } from "./render.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#view");
const roomLabel = document.querySelector<HTMLButtonElement>("#room-label");
const countLabel = document.querySelector<HTMLElement>("#count-label");
const banner = document.querySelector<HTMLElement>("#banner");
const hint = document.querySelector<HTMLElement>("#hint");

if (!canvas || !roomLabel || !countLabel || !banner || !hint) {
  throw new Error("missing HUD elements");
}

const view = canvas;
const roomButton = roomLabel;
const countText = countLabel;
const bannerEl = banner;
const hintEl = hint;

const rawRoom = new URLSearchParams(location.search).get("room");
const requestedRoom = rawRoom && rawRoom.trim() ? rawRoom.trim() : undefined;

let lastStatus: NetStatus = {
  room: requestedRoom ?? null,
  count: 0,
  phase: "connecting",
  banner: null,
};

const world = createWorld(view);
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

const queriedRole = roleFromQuery();
if (!picker || !skillButton) throw new Error("missing role picker");
if (hasResumeToken() || queriedRole) begin(queriedRole ?? "shatter");
else {
  for (const role of ["shatter", "ember", "builder"] as const) {
    document.getElementById(`role-${role}`)?.addEventListener("click", () => begin(role));
  }
}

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

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const move = input?.getMove() ?? { x: 0, z: 0 };
  if (move.x !== 0 || move.z !== 0) hideHint();
  net?.tick(dt, move);
  const view = net?.sample(now, dt) ?? blankFrame(queriedRole ?? "shatter");
  paintSkill(view);
  world.frame(dt, view);
  frameId = requestAnimationFrame(frame);
}

frameId = requestAnimationFrame(frame);

import.meta.hot?.dispose(() => {
  cancelAnimationFrame(frameId);
  window.clearTimeout(hintTimer);
  input?.destroy();
  net?.close();
  world.dispose();
});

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
    canCast: () => (net?.cooldown() ?? 0) <= 0,
    onSkill: (slot) => {
      hideHint();
      net?.skill(slot);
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
    fx: [],
    shake: false,
    self: { role, cd: 0 },
  };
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
