import { createInput } from "./input.ts";
import { createNet, type NetStatus } from "./net.ts";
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
const net = createNet({
  url: websocketUrl(),
  room: requestedRoom,
  onStatus: updateHud,
});
const input = createInput({
  onSkill: (slot) => {
    hideHint();
    net.skill(slot);
  },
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

function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const move = input.getMove();
  if (move.x !== 0 || move.z !== 0) hideHint();
  net.tick(dt, move);
  world.frame(dt, net.sample(now, dt));
  frameId = requestAnimationFrame(frame);
}

frameId = requestAnimationFrame(frame);

import.meta.hot?.dispose(() => {
  cancelAnimationFrame(frameId);
  window.clearTimeout(hintTimer);
  input.destroy();
  net.close();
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
