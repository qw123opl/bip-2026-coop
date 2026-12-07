import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
  const listeners = new Set();
  ws.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.method) {
      for (const listener of listeners) listener(message);
    }
    if (message.id === undefined || !pending.has(message.id)) return;
    const wait = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) wait.reject(new Error(JSON.stringify(message.error)));
    else wait.resolve(message.result);
  });
  const call = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  call.on = (listener) => listeners.add(listener);
  return call;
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
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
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
  const started = Date.now();
  for (;;) {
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
    await evaluate(send, sessionId, `document.querySelector("#role-shatter")?.click()`);
    if (Date.now() - started > 8000) throw new Error("role picker stayed open");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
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

async function touch(send, sessionId, type, x, y) {
  await send(
    "Input.dispatchTouchEvent",
    {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }],
    },
    sessionId,
  );
}

async function stickCenter(send, sessionId) {
  return evaluate(
    send,
    sessionId,
    `(() => {
      const rect = document.querySelector("#stick").getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`,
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
    const box = await stickCenter(send, sessionId);
    await touch(send, sessionId, "touchStart", box.x, box.y);
    await touch(send, sessionId, "touchMove", box.x + 70, box.y);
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
    await touch(send, sessionId, "touchStart", point.x, point.y);
    const pressed = await evaluate(
      send,
      sessionId,
      `document.querySelector('.skill[data-slot="1"]').classList.contains("on")`,
    );
    await touch(send, sessionId, "touchEnd", point.x, point.y);
    await screenshot(send, sessionId, path.join(dir, "skill.png"));
    await writeFile(path.join(dir, "pressed.txt"), `${pressed}\n`);
    console.log(JSON.stringify({ evidence: dir, pressed }));
    if (pressed !== true) throw new Error("skill button did not enter the on state");
  });
}

const ARTIFACTS = process.env.ARTIFACTS ?? "/opt/cursor/artifacts";
const SAMPLE_MS = 2000;
const BLANK_PAGE = `data:text/html,${encodeURIComponent(`<!doctype html><canvas id="c"></canvas><script>
const c = document.getElementById("c");
c.width = 390;
c.height = 844;
const gl = c.getContext("webgl");
if (!gl) c.dataset.ready = "0";
else {
  gl.clearColor(0.2, 0.2, 0.2, 1);
  c.dataset.ready = "1";
  const draw = () => { gl.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
}
</script>`)}`;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function chromeTreeCpu() {
  const root = Number(execFileSync("cat", [path.join(RUN, "chrome.pid")], { encoding: "utf8" }).trim());
  const text = execFileSync("ps", ["-eo", "pid=,ppid=,pcpu="], { encoding: "utf8" });
  const rows = new Map();
  const kids = new Map();
  for (const line of text.trim().split("\n")) {
    const [pid, ppid, cpu] = line.trim().split(/\s+/).map(Number);
    rows.set(pid, cpu);
    const list = kids.get(ppid) ?? [];
    list.push(pid);
    kids.set(ppid, list);
  }
  let sum = 0;
  const stack = [root];
  const seen = new Set();
  while (stack.length > 0) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    sum += rows.get(id) ?? 0;
    stack.push(...(kids.get(id) ?? []));
  }
  return Math.round(sum * 10) / 10;
}

async function play() {
  const dir = path.join(EVIDENCE, "play");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  await withChrome(async (send) => {
    const sessionId = await openPage(send, `${PAGE}&role=shatter`);
    const state = await waitFor(async () => {
      const hudState = await hud(send, sessionId);
      return hudState.room === `房間 ${ROOM}` && hudState.count === "1/4" ? hudState : null;
    });
    const frames = [];
    send.on((message) => {
      if (message.method !== "Page.screencastFrame") return;
      if (message.sessionId && message.sessionId !== sessionId) return;
      frames.push(Buffer.from(message.params.data, "base64"));
      send("Page.screencastFrameAck", { sessionId: message.params.sessionId }, sessionId).catch(() => {});
    });
    await send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 3 }, sessionId);
    const box = await stickCenter(send, sessionId);
    await touch(send, sessionId, "touchStart", box.x, box.y);
    const started = Date.now();
    let saved = false;
    while (Date.now() - started < 21000) {
      const t = (Date.now() - started) / 1000;
      await touch(
        send,
        sessionId,
        "touchMove",
        box.x + Math.cos(t) * 72,
        box.y + Math.sin(t) * 72,
      );
      if (!saved && Date.now() - started > 800) {
        const knob = await evaluate(send, sessionId, `document.querySelector("#stick-knob").style.transform`);
        if (!String(knob).includes("translate(") || String(knob).includes("translate(0px, 0px)")) {
          throw new Error(`stick knob did not move: ${knob}`);
        }
        await screenshot(send, sessionId, path.join(dir, "play-phone.png"));
        saved = true;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await touch(send, sessionId, "touchEnd", box.x, box.y);
    await send("Page.stopScreencast", {}, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (frames.length < 20) throw new Error(`only ${frames.length} frames`);
    const frameDir = path.join(dir, "frames");
    await mkdir(frameDir, { recursive: true });
    for (let i = 0; i < frames.length; i += 1) {
      await writeFile(path.join(frameDir, `frame-${String(i).padStart(4, "0")}.jpg`), frames[i]);
    }
    const seconds = 21;
    const mp4 = path.join(dir, "play-phone.mp4");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-framerate",
        String(frames.length / seconds),
        "-i",
        path.join(frameDir, "frame-%04d.jpg"),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        mp4,
      ],
      { stdio: "inherit" },
    );
    await rm(frameDir, { recursive: true, force: true });
    const pngOut = path.join(ARTIFACTS, "play-phone.png");
    const mp4Out = path.join(ARTIFACTS, "play-phone.mp4");
    await copyFile(path.join(dir, "play-phone.png"), pngOut);
    await copyFile(mp4, mp4Out);
    const report = { hud: state, frames: frames.length, seconds, png: pngOut, mp4: mp4Out };
    await writeFile(path.join(dir, "play.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  });
}

async function fps() {
  const dir = path.join(EVIDENCE, "fps");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const uptime = execFileSync("uptime", { encoding: "utf8" }).trim();
  const cores = Number(execFileSync("nproc", { encoding: "utf8" }).trim());
  const runs = [];
  const sampleJs = `(() => new Promise((resolve) => {
    const start = performance.now();
    let frames = 0;
    const tick = (now) => {
      frames += 1;
      if (now - start >= ${SAMPLE_MS}) resolve({ frames, ms: now - start, fps: frames / ((now - start) / 1000) });
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }))()`;
  await withChrome(async (send) => {
    const sessionId = await openPage(send, `${PAGE}&role=shatter`);
    for (let i = 0; i < 3; i += 1) {
      await send("Page.navigate", { url: `${PAGE}&role=shatter` }, sessionId);
      const hudState = await waitFor(async () => {
        const state = await hud(send, sessionId);
        return state.room === `房間 ${ROOM}` && state.count === "1/4" ? state : null;
      });
      const game = await evaluate(send, sessionId, sampleJs);
      const cpu = chromeTreeCpu();
      runs.push({ side: "game", run: i + 1, hud: hudState, frames: game.frames, ms: game.ms, fps: game.fps, chromeCpuPercent: cpu });
      if (game.frames < 10) throw new Error(`game sample ${i + 1} produced ${game.frames} frames`);
      await send("Page.navigate", { url: BLANK_PAGE }, sessionId);
      await waitFor(async () => {
        const ready = await evaluate(send, sessionId, `document.querySelector("#c")?.dataset.ready ?? ""`);
        if (ready === "0") throw new Error("blank WebGL context failed");
        return ready === "1" ? ready : null;
      });
      const blank = await evaluate(send, sessionId, sampleJs);
      runs.push({ side: "blank", run: i + 1, frames: blank.frames, ms: blank.ms, fps: blank.fps });
      if (blank.frames < 10) throw new Error(`blank sample ${i + 1} produced ${blank.frames} frames`);
    }
  });
  const gameFps = runs.filter((run) => run.side === "game").map((run) => run.fps);
  const blankFps = runs.filter((run) => run.side === "blank").map((run) => run.fps);
  const report = {
    claim: "Median requestAnimationFrame rate over 2 seconds. Game page versus a WebGL clear page. Three alternating runs in one headless Chrome. SwiftShader often holds the blank page near 60.",
    uptime,
    cores,
    errors: 0,
    runs,
    gameMedian: median(gameFps),
    blankMedian: median(blankFps),
    gameRange: [Math.min(...gameFps), Math.max(...gameFps)],
    blankRange: [Math.min(...blankFps), Math.max(...blankFps)],
  };
  const file = path.join(dir, "fps.json");
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  await copyFile(file, path.join(ARTIFACTS, "fps.json"));
  console.log(JSON.stringify({ gameMedian: report.gameMedian, blankMedian: report.blankMedian, file: path.join(ARTIFACTS, "fps.json") }));
}

const command = process.argv[2];
const commands = { doctor, "two-players": twoPlayers, move: moveStick, skill: skillButton, play, fps };
const run = commands[command];
if (!run) {
  console.error("usage: drive.mjs doctor|two-players|move|skill|play|fps");
  process.exit(2);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
