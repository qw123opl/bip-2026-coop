import { isSkillSlot, type SkillSlot } from "@bip/shared";

const MOVE_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);

export type Move = { x: number; z: number };

export function createInput(options: { onSkill: (slot: SkillSlot) => void }): {
  getMove: () => Move;
  destroy: () => void;
} {
  const stick = requiredElement("stick");
  const knob = requiredElement("stick-knob");
  const skills = document.querySelectorAll<HTMLButtonElement>(".skill");
  const keys = new Set<string>();
  const abort = new AbortController();
  const signal = abort.signal;

  let pointerId: number | null = null;
  let stickX = 0;
  let stickY = 0;

  stick.addEventListener("pointerdown", onPointerDown, { signal });
  stick.addEventListener("pointermove", onPointerMove, { signal });
  stick.addEventListener("pointerup", onPointerUp, { signal });
  stick.addEventListener("pointercancel", onPointerUp, { signal });
  window.addEventListener("keydown", onKeyDown, { signal });
  window.addEventListener("keyup", onKeyUp, { signal });
  window.addEventListener("blur", clearKeys, { signal });
  window.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });

  for (const button of skills) {
    button.addEventListener(
      "pointerdown",
      (event) => {
        event.preventDefault();
        const slot = Number(button.dataset.slot);
        if (!isSkillSlot(slot)) return;
        pulse(button);
        options.onSkill(slot);
      },
      { signal },
    );
  }

  return {
    getMove,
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

  function onKeyDown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if (MOVE_KEYS.has(key)) {
      keys.add(key);
      event.preventDefault();
    }
    if (event.repeat) return;
    if (key === "1" || key === "2" || key === "3") {
      event.preventDefault();
      const slot = Number(key);
      if (!isSkillSlot(slot)) return;
      const button = document.querySelector<HTMLButtonElement>(`.skill[data-slot="${slot}"]`);
      if (button) pulse(button);
      options.onSkill(slot);
    }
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
