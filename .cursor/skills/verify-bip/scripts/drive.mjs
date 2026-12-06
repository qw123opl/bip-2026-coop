import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const { WebSocket } = require(path.join(repoRoot, "node_modules/ws"));

const RUN = "/tmp/verify-bip";
const EVIDENCE = path.join(RUN, "evidence");
const CDP_PORT = 9333;
const ROOM = "VERIFY";
const PAGE = `http://127.0.0.1:5173/?room=${ROOM}`;

function getText(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.setTimeout(2000, () => {
      req.destroy(new Error(`timeout ${url}`));
    });
  });
}

async function doctor() {
  const health = await getText("http://127.0.0.1:8787/health");
  const page = await getText("http://127.0.0.1:5173/");
  let owned = false;
  try {
    const pid = (await readFile(path.join(RUN, "server.pid"), "utf8")).trim();
    process.kill(Number(pid), 0);
    owned = true;
  } catch {
    owned = false;
  }
  const report = {
    health: health.status === 200 && health.body.trim() === "ok",
    vite: page.status === 200,
    ownedByThisRun: owned,
  };
  console.log(JSON.stringify(report));
  if (!report.health || !report.vite || !report.ownedByThisRun) process.exit(1);
}

function connectCdp() {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${CDP_PORT}/json/version`, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        const version = JSON.parse(body);
        const ws = new WebSocket(version.webSocketDebuggerUrl);
        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
      });
    });
    req.on("error", reject);
  });
}

function sender(ws) {
  let next = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id === undefined || !pending.has(message.id)) return;
    const wait = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) wait.reject(new Error(JSON.stringify(message.error)));
    else wait.resolve(message.result);
  });
  return (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
}

async function launchChrome() {
  await mkdir(RUN, { recursive: true });
  const chrome = spawn(
    "/usr/local/bin/google-chrome",
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--use-gl=angle",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${path.join(RUN, "chrome-profile")}`,
    ],
    { stdio: "ignore" },
  );
  await writeFile(path.join(RUN, "chrome.pid"), String(chrome.pid));
  for (let i = 0; i < 50; i += 1) {
    try {
      return await connectCdp();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("chrome debugging port did not open");
}

async function settleRole(send, sessionId) {
  await waitFor(async () => {
    const ready = await evaluate(
      send,
      sessionId,
      `!!(document.querySelector("#role-picker") || document.querySelector("#stick"))`,
    );
    return ready ? true : null;
  });
  const visible = await evaluate(
    send,
    sessionId,
    `(() => {
      const el = document.querySelector("#role-picker");
      if (!el || el.hidden) return false;
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    })()`,
  );
  if (!visible) return;
  const point = await evaluate(
    send,
    sessionId,
    `(() => {
      const rect = document.querySelector("#role-shatter").getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`,
  );
  await send(
    "Input.dispatchMouseEvent",
    { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 },
    sessionId,
  );
  await send(
    "Input.dispatchMouseEvent",
    { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 },
    sessionId,
  );
}

async function openPage(send, url) {
  const created = await send("Target.createBrowserContext");
  const target = await send("Target.createTarget", {
    url: "about:blank",
    browserContextId: created.browserContextId,
  });
  const attached = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await send("Page.enable", {}, sessionId);
  await send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
    sessionId,
  );
  await send("Page.navigate", { url }, sessionId);
  return sessionId;
}

async function evaluate(send, sessionId, expression) {
  const result = await send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function waitFor(read) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() - started > 8000) throw new Error("timed out waiting for the page");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function hud(send, sessionId) {
  return evaluate(
    send,
    sessionId,
    `({
      room: document.querySelector("#room-label")?.textContent ?? "",
      count: document.querySelector("#count-label")?.textContent ?? "",
      banner: document.querySelector("#banner")?.textContent ?? "",
      stick: document.querySelector("#stick")?.getAttribute("aria-label") ?? ""
    })`,
  );
}

async function screenshot(send, sessionId, file) {
  const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(shot.data, "base64"));
}

async function withChrome(run) {
  const ws = await launchChrome();
  const send = sender(ws);
  try {
    await run(send);
  } finally {
    ws.close();
    const pid = Number(await readFile(path.join(RUN, "chrome.pid"), "utf8"));
    process.kill(pid, "SIGKILL");
  }
}

async function twoPlayers() {
  const dir = path.join(EVIDENCE, "second-player");
  await withChrome(async (send) => {
    const first = await openPage(send, PAGE);
    const second = await openPage(send, PAGE);
    await settleRole(send, first);
    await settleRole(send, second);
    const seen = await waitFor(async () => {
      const a = await hud(send, first);
      const b = await hud(send, second);
      if (a.room === `房間 ${ROOM}` && b.room === `房間 ${ROOM}` && a.count === "2/4" && b.count === "2/4") {
        return { a, b };
      }
      return null;
    });
    await screenshot(send, first, path.join(dir, "player-a.png"));
    await screenshot(send, second, path.join(dir, "player-b.png"));
    await writeFile(path.join(dir, "hud.json"), JSON.stringify(seen, null, 2));
    console.log(JSON.stringify({ evidence: dir, ...seen }));
  });
}

async function moveStick() {
  const dir = path.join(EVIDENCE, "move-stick");
  await withChrome(async (send) => {
    const sessionId = await openPage(send, PAGE);
    await settleRole(send, sessionId);
    await waitFor(async () => {
      const state = await hud(send, sessionId);
      return state.count === "1/4" ? state : null;
    });
    const box = await evaluate(
      send,
      sessionId,
      `(() => {
        const rect = document.querySelector("#stick").getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`,
    );
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 }, sessionId);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 70, y: box.y, button: "left" }, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const knob = await evaluate(send, sessionId, `document.querySelector("#stick-knob").style.transform`);
    await screenshot(send, sessionId, path.join(dir, "stick.png"));
    await writeFile(path.join(dir, "knob.txt"), `${knob}\n`);
    console.log(JSON.stringify({ evidence: dir, knob }));
    if (!knob.includes("translate(") || knob.includes("translate(0px, 0px)")) {
      throw new Error(`stick knob did not move: ${knob}`);
    }
  });
}

async function skillButton() {
  const dir = path.join(EVIDENCE, "skill-button");
  await withChrome(async (send) => {
    const sessionId = await openPage(send, PAGE);
    await settleRole(send, sessionId);
    await waitFor(async () => {
      const state = await hud(send, sessionId);
      return state.count === "1/4" ? state : null;
    });
    const point = await evaluate(
      send,
      sessionId,
      `(() => {
        const rect = document.querySelector('.skill[data-slot="1"]').getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`,
    );
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 }, sessionId);
    const pressed = await evaluate(
      send,
      sessionId,
      `document.querySelector('.skill[data-slot="1"]').classList.contains("on")`,
    );
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 }, sessionId);
    await screenshot(send, sessionId, path.join(dir, "skill.png"));
    await writeFile(path.join(dir, "pressed.txt"), `${pressed}\n`);
    console.log(JSON.stringify({ evidence: dir, pressed }));
    if (pressed !== true) throw new Error("skill button did not enter the on state");
  });
}

const command = process.argv[2];
const commands = { doctor, "two-players": twoPlayers, move: moveStick, skill: skillButton };
const run = commands[command];
if (!run) {
  console.error("usage: drive.mjs doctor|two-players|move|skill");
  process.exit(2);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
