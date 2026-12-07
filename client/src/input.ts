import { AIM_CANCEL, aimStick } from "@bip/shared";

const MOVE_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);
const AIM_DRAG_SCALE = 1.4;

export type Move = { x: number; z: number };

/**
 * `stick` is a world-oriented drag vector of length at most 1. `screen` is a client pixel
 * the caller projects onto the ground, so it follows the camera.
 */
export type Aim = { kind: "stick"; x: number; z: number } | { kind: "screen"; sx: number; sy: number };

export function createInput(options: {
  view: HTMLElement;
  onCast: (aim: Aim | null) => void;
  canCast: () => boolean;
}): {
  getMove: () => Move;
  getAim: () => Aim | null;
  destroy: () => void;
} {
  const stick = requiredElement("stick");
  const knob = requiredElement("stick-knob");
  const skill = document.querySelector<HTMLButtonElement>('.skill[data-slot="1"]');
  if (!skill) throw new Error("missing skill 1");
  const skillButton = skill;
  const keys = new Set<string>();
  const abort = new AbortController();
  const signal = abort.signal;

  let pointerId: number | null = null;
  let stickX = 0;
  let stickY = 0;

  const drag = { id: null as number | null, mouse: false, left: false, cx: 0, cy: 0, reach: 1 };
  const stickAim: Extract<Aim, { kind: "stick" }> = { kind: "stick", x: 0, z: 0 };
  const screenAim: Extract<Aim, { kind: "screen" }> = { kind: "screen", sx: 0, sy: 0 };
  let hasMouse = false;
  let hovering = false;

  stick.addEventListener("pointerdown", onPointerDown, { signal });
  stick.addEventListener("pointermove", onPointerMove, { signal });
  stick.addEventListener("pointerup", onPointerUp, { signal });
  stick.addEventListener("pointercancel", onPointerUp, { signal });
  skillButton.addEventListener("pointerdown", onAimDown, { signal });
  skillButton.addEventListener("pointermove", onAimMove, { signal });
  skillButton.addEventListener("pointerup", (event) => onAimEnd(event, true), { signal });
  skillButton.addEventListener("pointercancel", (event) => onAimEnd(event, false), { signal });
  options.view.addEventListener("pointermove", onViewMove, { signal });
  options.view.addEventListener("pointerdown", onViewDown, { signal });
  options.view.addEventListener("pointerleave", onViewLeave, { signal });
  window.addEventListener("keydown", onKeyDown, { signal });
  window.addEventListener("keyup", onKeyUp, { signal });
  window.addEventListener("blur", clearKeys, { signal });
  window.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  for (const other of document.querySelectorAll<HTMLButtonElement>(".skill")) {
    if (other === skillButton) continue;
    other.addEventListener("pointerdown", (event) => event.preventDefault(), { signal });
  }

  return {
    getMove,
    getAim,
    destroy: () => abort.abort(),
  };

  function onPointerDown(event: PointerEvent): void {
    if (pointerId !== null) return;
    pointerId = event.pointerId;
    stick.setPointerCapture(event.pointerId);
    stick.classList.add("active");
    placeKnob(event);
  }

  function onPointerMove(event: PointerEvent): void {
    if (event.pointerId !== pointerId) return;
    placeKnob(event);
  }

  function onPointerUp(event: PointerEvent): void {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    stick.classList.remove("active");
    knob.style.transform = "translate(0px, 0px)";
    stickX = 0;
    stickY = 0;
  }

  function placeKnob(event: PointerEvent): void {
    const rect = stick.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const max = rect.width * 0.34;
    const mag = Math.hypot(dx, dy);
    const scale = mag > max && mag > 0 ? max / mag : 1;
    const px = dx * scale;
    const py = dy * scale;
    knob.style.transform = `translate(${px}px, ${py}px)`;
    const dead = deadzone(px / max, -py / max);
    stickX = dead.x;
    stickY = dead.y;
  }

  function onAimDown(event: PointerEvent): void {
    event.preventDefault();
    if (drag.id !== null) return;
    const rect = skillButton.getBoundingClientRect();
    drag.id = event.pointerId;
    drag.mouse = event.pointerType === "mouse";
    drag.left = false;
    drag.cx = rect.left + rect.width / 2;
    drag.cy = rect.top + rect.height / 2;
    drag.reach = Math.max(1, rect.width * AIM_DRAG_SCALE);
    stickAim.x = 0;
    stickAim.z = 0;
    skillButton.setPointerCapture(event.pointerId);
    skillButton.classList.add("on");
  }

  function onAimMove(event: PointerEvent): void {
    if (event.pointerId !== drag.id) return;
    const rect = skillButton.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) drag.left = true;
    const view = window.visualViewport;
    const width = view?.width ?? window.innerWidth;
    const height = view?.height ?? window.innerHeight;
    const originX = view?.offsetLeft ?? 0;
    const originY = view?.offsetTop ?? 0;
    const aimed = aimStick(event.clientX - drag.cx, event.clientY - drag.cy, {
      left: drag.cx - originX,
      right: originX + width - drag.cx,
      up: drag.cy - originY,
      down: originY + height - drag.cy,
    }, drag.reach);
    stickAim.x = aimed.x;
    stickAim.z = aimed.z;
  }

  function onAimEnd(event: PointerEvent, release: boolean): void {
    if (event.pointerId !== drag.id) return;
    drag.id = null;
    skillButton.classList.remove("on");
    if (!release || !options.canCast()) return;
    if (Math.hypot(stickAim.x, stickAim.z) >= AIM_CANCEL) cast(stickAim);
    else if (drag.mouse && !drag.left) cast(hasMouse ? screenAim : null);
  }

  function onViewMove(event: PointerEvent): void {
    if (event.pointerType !== "mouse") return;
    noteMouse(event);
  }

  function onViewDown(event: PointerEvent): void {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    noteMouse(event);
    if (options.canCast()) cast(screenAim);
  }

  function onViewLeave(event: PointerEvent): void {
    if (event.pointerType === "mouse") hovering = false;
  }

  function noteMouse(event: PointerEvent): void {
    screenAim.sx = event.clientX;
    screenAim.sy = event.clientY;
    hasMouse = true;
    hovering = true;
  }

  function getAim(): Aim | null {
    if (drag.id !== null) return Math.hypot(stickAim.x, stickAim.z) >= AIM_CANCEL ? stickAim : null;
    return hovering ? screenAim : null;
  }

  function cast(aim: Aim | null): void {
    pulse(skillButton);
    options.onCast(aim);
  }

  function onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (MOVE_KEYS.has(key)) {
      keys.add(key);
      event.preventDefault();
    }
    if (event.repeat) return;
    if (key !== "1") return;
    event.preventDefault();
    if (!options.canCast()) return;
    cast(hasMouse ? screenAim : null);
  }

  function onKeyUp(event: KeyboardEvent): void {
    keys.delete(event.key.toLowerCase());
  }

  function clearKeys(): void {
    keys.clear();
  }

  function getMove(): Move {
    let x = stickX;
    let y = stickY;
    if (keys.has("a") || keys.has("arrowleft")) x -= 1;
    if (keys.has("d") || keys.has("arrowright")) x += 1;
    if (keys.has("w") || keys.has("arrowup")) y += 1;
    if (keys.has("s") || keys.has("arrowdown")) y -= 1;
    // Screen-up is world -Z: the camera sits on +Z and looks toward -Z.
    return { x, z: -y };
  }
}

function deadzone(x: number, y: number): { x: number; y: number } {
  const mag = Math.hypot(x, y);
  if (mag < 0.18) return { x: 0, y: 0 };
  const scaled = Math.min(1, (mag - 0.18) / 0.82);
  return { x: (x / mag) * scaled, y: (y / mag) * scaled };
}

function pulse(button: HTMLElement): void {
  button.classList.add("on");
  window.setTimeout(() => button.classList.remove("on"), 320);
}

function requiredElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element;
}
