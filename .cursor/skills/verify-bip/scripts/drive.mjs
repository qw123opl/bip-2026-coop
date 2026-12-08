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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cellTile(tiles, x, z) {
  const i = Math.floor(x + 8);
  const k = Math.floor(z + 8);
  if (i < 0 || k < 0 || i > 15 || k > 15 || !tiles) return null;
  return tiles[i + k * 16];
}

function pitEdge(tiles) {
  const size = 16;
  const origin = -8;
  for (let index = 0; index < tiles.length; index += 1) {
    if (tiles[index] !== 1 && tiles[index] !== 6) continue;
    const x = index % size;
    const z = Math.floor(index / size);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= size || nz >= size) continue;
      if (tiles[nx + nz * size] === 0) return { x: origin + nx + 0.5, z: origin + nz + 0.5 };
    }
  }
  return null;
}

async function bip(send, sessionId) {
  return evaluate(send, sessionId, `window.__bip`);
}

async function moveTo(send, sessionId, x, z, tolerance = 0.3) {
  const started = Date.now();
  let last = null;
  let still = 0;
  while (Date.now() - started < 20000) {
    const view = await bip(send, sessionId);
    const me = view?.players?.find((player) => player.local);
    if (!me) {
      await sleep(80);
      continue;
    }
    const dx = x - me.x;
    const dz = z - me.z;
    if (Math.hypot(dx, dz) < tolerance) {
      await evaluate(send, sessionId, `window.__bipMove(0,0)`);
      return me;
    }
    if (last && Math.hypot(me.x - last.x, me.z - last.z) < 0.04) still += 1;
    else still = 0;
    last = me;
    const len = Math.hypot(dx, dz) || 1;
    let mx = dx / len;
    let mz = dz / len;
    if (still > 4) {
      const inward = me.x + me.z * 0.2;
      const turn = still % 10 < 5 ? 1 : -1;
      const prefer = inward < 0 ? 1 : -1;
      const side = still % 20 < 10 ? prefer : turn;
      mx += -(dz / len) * side;
      mz += (dx / len) * side;
    }
    const mag = Math.hypot(mx, mz) || 1;
    await evaluate(send, sessionId, `window.__bipMove(${mx / mag}, ${mz / mag})`);
    await sleep(70);
  }
  throw new Error(`missed (${x}, ${z}) at ${JSON.stringify(last)}`);
}

async function nudgeTo(send, sessionId, x, z, ms = 3500) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const view = await bip(send, sessionId);
    const me = view?.players?.find((player) => player.local);
    if (!me) {
      await sleep(70);
      continue;
    }
    const dx = x - me.x;
    const dz = z - me.z;
    if (Math.hypot(dx, dz) < 0.8) {
      await evaluate(send, sessionId, `window.__bipMove(0,0)`);
      return me;
    }
    const len = Math.hypot(dx, dz) || 1;
    await evaluate(send, sessionId, `window.__bipMove(${dx / len}, ${dz / len})`);
    await sleep(70);
  }
  await evaluate(send, sessionId, `window.__bipMove(0,0)`);
  const view = await bip(send, sessionId);
  return view?.players?.find((player) => player.local) ?? null;
}

function aheadCell(me) {
  const i = Math.floor(me.x + 8);
  const k = Math.floor(me.z + 8);
  return { x: -8 + i + 2.5, z: -8 + k + 0.5 };
}

async function castAt(send, sessionId, x, z) {
  await evaluate(send, sessionId, `window.__bipMove(0,0)`);
  await evaluate(send, sessionId, `window.__bipCast(${x}, ${z})`);
  await sleep(280);
}

async function seen(send, sessionId) {
  const view = await bip(send, sessionId);
  return view?.seen ?? [];
}

async function combos() {
  const dir = path.join(EVIDENCE, "combos");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const room = "COMBO12";
  await withChrome(async (send) => {
    const shatter = await openPage(send, `http://127.0.0.1:5173/?room=${room}&role=shatter&drive=1`);
    const builder = await openPage(send, `http://127.0.0.1:5173/?room=${room}&role=builder&drive=1`);
    await waitFor(async () => {
      const a = await hud(send, shatter);
      const b = await hud(send, builder);
      return a.count === "2/4" && b.count === "2/4" ? a : null;
    });
    await sleep(400);
    const frames = [];
    send.on((message) => {
      if (message.method !== "Page.screencastFrame") return;
      if (message.sessionId && message.sessionId !== shatter) return;
      frames.push(Buffer.from(message.params.data, "base64"));
      send("Page.screencastFrameAck", { sessionId: message.params.sessionId }, shatter).catch(() => {});
    });
    await send("Page.startScreencast", { format: "jpeg", quality: 55, everyNthFrame: 2 }, shatter);

    await moveTo(send, shatter, 0, -1.2);
    await moveTo(send, builder, 1.2, -0.6);
    let slammed = false;
    let attempts = 0;
    const slamUntil = Date.now() + 20000;
    while (Date.now() < slamUntil && !slammed && attempts < 5) {
      const view = await bip(send, shatter);
      const me = view.players.find((player) => player.local);
      if (!me) {
        await sleep(150);
        continue;
      }
      const minion = [...view.minions]
        .filter((item) => item.z > me.z + 0.5)
        .sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
      if (!minion || Math.hypot(minion.x - me.x, minion.z - me.z) > 2.4) {
        await sleep(150);
        continue;
      }
      attempts += 1;
      await moveTo(send, builder, minion.x, minion.z - 0.35);
      await moveTo(send, shatter, minion.x - 1, minion.z - 1.05);
      const live = await bip(send, shatter);
      const body = live.minions.find((item) => item.id === minion.id) ?? live.minions[0];
      const caster = live.players.find((player) => player.local);
      if (!body || !caster) continue;
      await castAt(send, builder, body.x, body.z + 0.95);
      await castAt(send, shatter, caster.x + 1.4, caster.z);
      await sleep(1000);
      slammed = (await seen(send, shatter)).includes("slam");
    }
    if (!slammed) {
      const view = await bip(send, shatter);
      throw new Error(`slam missing ${JSON.stringify({ seen: view.seen, minions: view.minions, combos: view.combos })}`);
    }
    await sleep(400);
    await screenshot(send, shatter, path.join(dir, "slam.png"));

    await sleep(1000);
    const stood = await moveTo(send, shatter, -4.2, -4.2);
    await moveTo(send, builder, -4.2, -3.2);
    const aim = aheadCell(stood);
    await castAt(send, builder, aim.x, aim.z);
    await sleep(400);
    await castAt(send, shatter, aim.x, aim.z);
    await sleep(500);
    await evaluate(send, builder, `window.__bipRole("ember")`);
    await sleep(300);
    await castAt(send, builder, aim.x, aim.z);
    await sleep(700);
    if (!(await seen(send, shatter)).includes("lava")) {
      const view = await bip(send, shatter);
      throw new Error(`lava missing ${JSON.stringify({ seen: view.seen, combos: view.combos })}`);
    }
    await screenshot(send, shatter, path.join(dir, "lava.png"));

    await moveTo(send, shatter, 5.5, -1.6);
    await moveTo(send, builder, 5.5, 1.5);
    const pileUntil = Date.now() + 12000;
    while (Date.now() < pileUntil) {
      const view = await bip(send, shatter);
      const piled = view.minions.some((minion) => Math.hypot(minion.x - 5.5, minion.z + 1.6) < 0.7);
      if (piled) break;
      await sleep(200);
    }
    await castAt(send, builder, 5.5, -1.5);
    await evaluate(send, shatter, `window.__bipMove(0, 1)`);
    await sleep(450);
    await evaluate(send, builder, `window.__bipRole("builder")`);
    await sleep(200);
    await castAt(send, builder, 5.5, -0.5);
    await sleep(400);
    const raised = await bip(send, builder);
    const aimTile = cellTile(raised.tiles, 5.5, -0.5);
    if (aimTile !== 2) {
      const caster = raised.players.find((player) => player.local);
      throw new Error(
        `wall missing ${JSON.stringify({ role: caster?.role, x: caster?.x, z: caster?.z, aimTile })}`,
      );
    }
    await moveTo(send, shatter, 5.5, 2.2);
    const funnelUntil = Date.now() + 8000;
    while (Date.now() < funnelUntil && !(await seen(send, shatter)).includes("funnel")) {
      await sleep(200);
    }
    if (!(await seen(send, shatter)).includes("funnel")) {
      const view = await bip(send, shatter);
      throw new Error(`funnel missing ${JSON.stringify({ seen: view.seen, minions: view.minions, combos: view.combos })}`);
    }
    await sleep(400);
    await screenshot(send, shatter, path.join(dir, "funnel.png"));
    const hudState = await hud(send, shatter);
    const comboText = await evaluate(send, shatter, `document.querySelector("#combo-label")?.textContent ?? ""`);
    await send("Page.stopScreencast", {}, shatter);
    await sleep(300);
    const frameDir = path.join(dir, "frames");
    await mkdir(frameDir, { recursive: true });
    for (let i = 0; i < frames.length; i += 1) {
      await writeFile(path.join(frameDir, `frame-${String(i).padStart(4, "0")}.jpg`), frames[i]);
    }
    const seconds = Math.max(frames.length / 12, 1);
    const mp4 = path.join(dir, "combos-phone.mp4");
    execFileSync(
      "ffmpeg",
      ["-y", "-framerate", String(frames.length / seconds), "-i", path.join(frameDir, "frame-%04d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4],
      { stdio: "inherit" },
    );
    await rm(frameDir, { recursive: true, force: true });
    await copyFile(path.join(dir, "slam.png"), path.join(ARTIFACTS, "combo-slam.png"));
    await copyFile(path.join(dir, "lava.png"), path.join(ARTIFACTS, "combo-lava.png"));
    await copyFile(path.join(dir, "funnel.png"), path.join(ARTIFACTS, "combo-funnel.png"));
    await copyFile(mp4, path.join(ARTIFACTS, "combos-phone.mp4"));
    const report = { hud: hudState, comboText, frames: frames.length, seen: await seen(send, shatter) };
    await writeFile(path.join(dir, "hud.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  });
}

async function record(send, sessionId, frames) {
  send.on((message) => {
    if (message.method !== "Page.screencastFrame") return;
    if (message.sessionId && message.sessionId !== sessionId) return;
    frames.push(Buffer.from(message.params.data, "base64"));
    send("Page.screencastFrameAck", { sessionId: message.params.sessionId }, sessionId).catch(() => {});
  });
  await send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 2 }, sessionId);
}

async function finishRecording(send, sessionId, frames, dir, mp4Name) {
  await send("Page.stopScreencast", {}, sessionId);
  await sleep(300);
  const frameDir = path.join(dir, "frames");
  await mkdir(frameDir, { recursive: true });
  for (let i = 0; i < frames.length; i += 1) {
    await writeFile(path.join(frameDir, `frame-${String(i).padStart(4, "0")}.jpg`), frames[i]);
  }
  const seconds = Math.max(frames.length / 12, 1);
  const mp4 = path.join(dir, mp4Name);
  execFileSync(
    "ffmpeg",
    ["-y", "-framerate", String(frames.length / seconds), "-i", path.join(frameDir, "frame-%04d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4],
    { stdio: "inherit" },
  );
  await rm(frameDir, { recursive: true, force: true });
  return mp4;
}

async function cycle() {
  const dir = path.join(EVIDENCE, "cycle");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const room = "CYCLEB";
  await withChrome(async (send) => {
    const page = await openPage(send, `http://127.0.0.1:5173/?room=${room}&drive=1`);
    await waitFor(async () => {
      const text = await evaluate(send, page, `document.querySelector("#role-picker")?.innerText ?? ""`);
      return text.includes("岳坤") && text.includes("裂川") && text.includes("焰璃") ? text : null;
    });
    const pickerText = await evaluate(send, page, `document.querySelector("#role-picker")?.innerText ?? ""`);
    if (/builder|shatter|ember/i.test(pickerText)) throw new Error(`picker shows an old role id: ${pickerText}`);
    await screenshot(send, page, path.join(dir, "picker.png"));
    const frames = [];
    await record(send, page, frames);
    await evaluate(send, page, `document.querySelector("#role-builder")?.click()`);
    await waitFor(async () => {
      const hudState = await hud(send, page);
      return hudState.room.includes(room) && hudState.count === "1/4" ? hudState : null;
    });
    await sleep(600);
    const names = await evaluate(
      send,
      page,
      `(() => ({
        hud: document.querySelector("#role-label")?.textContent ?? "",
        skill: document.querySelector('.skill[data-slot="1"]')?.getAttribute("aria-label") ?? "",
        tags: [...document.querySelectorAll("#role-switch .name")].map((el) => el.textContent).join(",")
      }))()`,
    );
    if (names.hud !== "岳坤 · 鎮山錘" || names.skill !== "鎮山錘" || names.tags !== "岳坤,裂川,焰璃") {
      throw new Error(`names ${JSON.stringify(names)}`);
    }
    await screenshot(send, page, path.join(dir, "names.png"));
    const stood = await moveTo(send, page, -4.2, -4.2);
    const aim = aheadCell(stood);
    await castAt(send, page, aim.x, aim.z);
    await sleep(2200);
    await evaluate(send, page, `window.__bipRole("shatter")`);
    await sleep(400);
    await castAt(send, page, aim.x, aim.z);
    await sleep(700);
    const broken = await bip(send, page);
    if (!broken.tiles?.includes(12)) {
      const me = broken.players?.find((player) => player.local);
      throw new Error(`rubble missing ${JSON.stringify({ role: me?.role, x: me?.x, z: me?.z, aim, tiles: broken.tiles?.filter((tile) => tile) })}`);
    }
    if (broken.seen?.includes("handoff")) throw new Error("the late break still counted as a handoff");
    await screenshot(send, page, path.join(dir, "rubble.png"));
    await evaluate(send, page, `window.__bipRole("ember")`);
    await sleep(300);
    const hudEmber = await evaluate(send, page, `document.querySelector("#role-label")?.textContent ?? ""`);
    if (hudEmber !== "焰璃 · 煉石") throw new Error(`ember hud ${hudEmber}`);
    await castAt(send, page, aim.x, aim.z);
    await sleep(500);
    const melted = await bip(send, page);
    if (!melted.tiles?.includes(14)) throw new Error("magma missing");
    if (!melted.seen?.includes("lava")) throw new Error(`lava combo missing ${JSON.stringify(melted.seen)}`);
    await screenshot(send, page, path.join(dir, "magma.png"));
    await evaluate(send, page, `window.__bipRole("builder")`);
    await castAt(send, page, aim.x, aim.z);
    await sleep(800);
    const pressed = await bip(send, page);
    if (!pressed.tiles?.includes(17)) throw new Error(`thick obsidian missing ${JSON.stringify(pressed.seen)}`);
    if (!pressed.seen?.includes("handoff")) throw new Error(`handoff missing ${JSON.stringify(pressed.seen)}`);
    const hudBuilder = await evaluate(send, page, `document.querySelector("#role-label")?.textContent ?? ""`);
    if (!hudBuilder.startsWith("岳坤")) throw new Error(hudBuilder);
    await screenshot(send, page, path.join(dir, "obsidian.png"));
    await sleep(1200);
    const mp4 = await finishRecording(send, page, frames, dir, "cycle-phone.mp4");
    await copyFile(path.join(dir, "picker.png"), path.join(ARTIFACTS, "cycle-picker.png"));
    await copyFile(path.join(dir, "names.png"), path.join(ARTIFACTS, "cycle-names.png"));
    await copyFile(path.join(dir, "rubble.png"), path.join(ARTIFACTS, "cycle-rubble.png"));
    await copyFile(path.join(dir, "magma.png"), path.join(ARTIFACTS, "cycle-magma.png"));
    await copyFile(path.join(dir, "obsidian.png"), path.join(ARTIFACTS, "cycle-obsidian.png"));
    await copyFile(mp4, path.join(ARTIFACTS, "cycle-phone.mp4"));
    const report = { names, frames: frames.length, seen: pressed.seen, hud: await hud(send, page) };
    await writeFile(path.join(dir, "hud.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  });
}

async function waitLong(read, ms, label) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = await read();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(label);
}

function gridCenter(index) {
  const i = index % 16;
  const k = Math.floor(index / 16);
  return { x: -8 + i + 0.5, z: -8 + k + 0.5 };
}

function besideIndex(index) {
  const i = index % 16;
  const k = Math.floor(index / 16);
  const ni = i >= 8 ? i - 1 : i + 1;
  return ni + k * 16;
}

function burnLane(view) {
  const tiles = view?.tiles;
  if (!tiles) return null;
  for (let n = 0; n < tiles.length; n += 1) {
    if (tiles[n] !== 18) continue;
    const mud = gridCenter(n);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const near = { x: mud.x + dx, z: mud.z + dz };
      const far = { x: mud.x + dx * 3, z: mud.z + dz * 3 };
      const gap = { x: mud.x + dx * 2, z: mud.z + dz * 2 };
      if (cellTile(tiles, near.x, near.z) !== 0 || cellTile(tiles, gap.x, gap.z) !== 0 || cellTile(tiles, far.x, far.z) !== 0) continue;
      if (mudNear(tiles, far.x, far.z)) continue;
      const oozeClose = view.minions?.some((minion) => minion.kind === "ooze" && Math.hypot(minion.x - mud.x, minion.z - mud.z) < 2.6);
      if (!oozeClose) continue;
      return { mud, near, far };
    }
  }
  return null;
}

function mudBesideGround(view) {
  const tiles = view?.tiles;
  if (!tiles) return null;
  const me = view.players?.find((player) => player.local);
  let best = null;
  let bestDist = Infinity;
  for (let n = 0; n < tiles.length; n += 1) {
    if (tiles[n] !== 18) continue;
    const mud = gridCenter(n);
    const crowded = view.minions?.some((minion) => minion.kind === "ooze" && Math.hypot(minion.x - mud.x, minion.z - mud.z) < 0.8);
    if (crowded) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ground = { x: mud.x + dx, z: mud.z + dz };
      if (cellTile(tiles, ground.x, ground.z) !== 0) continue;
      const dist = me ? Math.hypot(me.x - ground.x, me.z - ground.z) : 0;
      if (dist < bestDist) {
        best = { mud, ground };
        bestDist = dist;
      }
    }
  }
  return best;
}

function rubbleNear(tiles, x, z) {
  for (let dz = -1.5; dz <= 1.5; dz += 1) {
    for (let dx = -1.5; dx <= 1.5; dx += 1) {
      const spot = { x: x + dx, z: z + dz };
      if (cellTile(tiles, spot.x, spot.z) === 12) return spot;
    }
  }
  return null;
}

function mudNear(tiles, x, z) {
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      if (cellTile(tiles, x + dx, z + dz) === 18) return true;
    }
  }
  return false;
}

function clampWorld(value) {
  return Math.max(-6.2, Math.min(6.2, value));
}

function standPoint(x, z) {
  if (z > 4) return { x, z: Math.min(5.2, z - 2.4) };
  if (z < -4) return { x, z: Math.max(-5.2, z + 2.4) };
  return { x: x - 1.6, z };
}

async function craftObsidian(send, sessionId, x, z, thick) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await sleep(attempt === 0 ? 200 : 900);
    const stand = standPoint(x, z);
    await moveTo(send, sessionId, stand.x, stand.z, 0.9);
    await evaluate(send, sessionId, `window.__bipRole("builder")`);
    await sleep(250);
    await castAt(send, sessionId, x, z);
    await sleep(500);
    await evaluate(send, sessionId, `window.__bipRole("shatter")`);
    await sleep(250);
    await castAt(send, sessionId, x, z);
    await sleep(500);
    await evaluate(send, sessionId, `window.__bipRole("ember")`);
    await sleep(250);
    await castAt(send, sessionId, x, z);
    await sleep(thick ? 200 : 500);
    await evaluate(send, sessionId, `window.__bipRole("builder")`);
    await sleep(thick ? 120 : 300);
    if (!thick) await sleep(1500);
    await castAt(send, sessionId, x, z);
    await sleep(700);
    const view = await bip(send, sessionId);
    const tile = cellTile(view.tiles, x, z);
    if (thick ? tile === 17 : tile === 16) return view;
  }
  const view = await bip(send, sessionId);
  throw new Error(`craft failed ${JSON.stringify({ x, z, thick, tile: cellTile(view?.tiles, x, z), seen: view?.seen })}`);
}

async function rifts() {
  const dir = path.join(EVIDENCE, "rifts");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const room = "RIFT02";
  await withChrome(async (send) => {
    const page = await openPage(send, `http://127.0.0.1:5173/?room=${room}&role=builder&drive=1`);
    await waitFor(async () => {
      const hudState = await hud(send, page);
      return hudState.room.includes(room) && hudState.count === "1/4" ? hudState : null;
    });
    await sleep(500);
    const frames = [];
    await record(send, page, frames);
    const opening = await bip(send, page);
    const small = opening.rifts.find((rift) => rift.size === "small");
    const other = opening.rifts.find((rift) => rift.size === "small" && rift.id !== small?.id);
    const large = opening.rifts.find((rift) => rift.size === "large");
    if (!small || !other || !large) throw new Error(`rift layout ${JSON.stringify(opening.rifts)}`);
    const smallSpot = gridCenter(besideIndex(small.cells[0]));
    const otherSpot = gridCenter(besideIndex(other.cells[0]));
    const largeAnchor = large.cells[0];
    const largeI = largeAnchor % 16;
    const largeK = Math.floor(largeAnchor / 16);
    const softSpot = gridCenter(largeI + 2 + largeK * 16);
    const thickSpot = gridCenter(largeI + 1 + (largeK + 2) * 16);
    const smallStand = standPoint(smallSpot.x, smallSpot.z);
    await moveTo(send, page, smallStand.x, smallStand.z);
    await castAt(send, page, smallSpot.x, smallSpot.z);
    await waitLong(async () => {
      const view = await bip(send, page);
      const near = view.minions.some((minion) => Math.hypot(minion.x - smallSpot.x, minion.z - smallSpot.z) < 2.4);
      return near ? view : null;
    }, 12000, "rift did not spawn");
    await screenshot(send, page, path.join(dir, "spawn.png"));
    await waitLong(async () => {
      const view = await bip(send, page);
      return view.rifts.some((rift) => rift.warning) ? view : null;
    }, 20000, "mud warning did not start");
    await screenshot(send, page, path.join(dir, "warn.png"));
    await waitLong(async () => {
      const view = await bip(send, page);
      return cellTile(view.tiles, smallSpot.x, smallSpot.z) !== 2 ? view : null;
    }, 8000, "mud did not clear the wall");
    await screenshot(send, page, path.join(dir, "mud.png"));
    await craftObsidian(send, page, smallSpot.x, smallSpot.z, false);
    const sealedSmall = await bip(send, page);
    if (!sealedSmall.rifts.find((rift) => rift.id === small.id)?.sealed) throw new Error("small rift stayed open");
    await screenshot(send, page, path.join(dir, "seal-small.png"));
    const largeStand = standPoint(softSpot.x, softSpot.z);
    await moveTo(send, page, largeStand.x, largeStand.z);
    await craftObsidian(send, page, softSpot.x, softSpot.z, false);
    await waitLong(async () => ((await seen(send, page)).includes("soft") ? true : null), 2000, "missing soft feedback");
    const toast = await evaluate(send, page, `document.querySelector("#toast")?.textContent ?? ""`);
    if (toast !== "不夠硬") throw new Error(`toast ${toast}`);
    const stillOpen = await bip(send, page);
    if (stillOpen.rifts.find((rift) => rift.id === large.id)?.sealed) throw new Error("ordinary obsidian sealed the large rift");
    await screenshot(send, page, path.join(dir, "soft.png"));
    await craftObsidian(send, page, thickSpot.x, thickSpot.z, true);
    const sealedLarge = await bip(send, page);
    if (!sealedLarge.rifts.find((rift) => rift.id === large.id)?.sealed) throw new Error("joined obsidian did not seal the large rift");
    await screenshot(send, page, path.join(dir, "seal-large.png"));
    const otherStand = standPoint(otherSpot.x, otherSpot.z);
    await moveTo(send, page, otherStand.x, otherStand.z);
    await craftObsidian(send, page, otherSpot.x, otherSpot.z, false);
    await waitLong(async () => {
      const view = await bip(send, page);
      return view.victory ? view : null;
    }, 8000, "victory did not start");
    await sleep(700);
    const done = await bip(send, page);
    if (!done.seen.includes("ash") && !done.seen.includes("victory")) throw new Error(`clear missing ${JSON.stringify(done.seen)}`);
    const riftText = await evaluate(send, page, `document.querySelector("#rift-label")?.textContent ?? ""`);
    if (riftText !== "裂口 3/3") throw new Error(`hud ${riftText}`);
    await screenshot(send, page, path.join(dir, "victory.png"));
    await evaluate(send, page, `document.querySelector("#restart")?.click()`);
    await waitLong(async () => {
      const text = await evaluate(send, page, `document.querySelector("#rift-label")?.textContent ?? ""`);
      return text === "裂口 0/3" ? text : null;
    }, 4000, "restart did not reopen the rifts");
    const mp4 = await finishRecording(send, page, frames, dir, "rifts-phone.mp4");
    for (const name of ["spawn.png", "warn.png", "mud.png", "seal-small.png", "soft.png", "seal-large.png", "victory.png"]) {
      await copyFile(path.join(dir, name), path.join(ARTIFACTS, `rift-${name}`));
    }
    await copyFile(mp4, path.join(ARTIFACTS, "rifts-phone.mp4"));
    const report = {
      riftText,
      toast,
      frames: frames.length,
      seen: done.seen,
      victory: done.victory,
      pure: done.pure?.length ?? 0,
      hud: await hud(send, page),
    };
    await writeFile(path.join(dir, "hud.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  });
}

async function beasts() {
  const dir = path.join(EVIDENCE, "beasts");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const room = "BEAST28";
  const bare = process.env.BIP_BARE === "1";
  await withChrome(async (send) => {
    const page = await openPage(send, `http://127.0.0.1:5173/?room=${room}&role=builder&drive=1${bare ? "&bare=1" : ""}`);
    await waitFor(async () => {
      const hudState = await hud(send, page);
      return hudState.room.includes(room) && hudState.count === "1/4" ? hudState : null;
    });
    const frames = [];
    await record(send, page, frames);
    let kept = false;
    try {
    const home = { x: 0.4, z: 1.2 };
    let winding = null;
    let noted = null;
    const bait = Date.now();
    while (Date.now() - bait < 25000 && !winding) {
      const view = await bip(send, page);
      const me = view.players?.find((player) => player.local);
      if (!me) {
        await sleep(80);
        continue;
      }
      const body = view.minions.find((minion) => minion.kind === "rhino" && minion.pose === "windup");
      if (body) {
      const dist = Math.hypot(me.x - body.x, me.z - body.z);
      let cell = null;
      for (const along of [1.15, 1.55, 2.05]) {
        const candidate = { x: body.x + Math.sin(body.yaw) * along, z: body.z + Math.cos(body.yaw) * along };
        if (cellTile(view.tiles, candidate.x, candidate.z) !== 0 || mudNear(view.tiles, candidate.x, candidate.z)) continue;
        if (Math.hypot(candidate.x - me.x, candidate.z - me.z) < 1.15) continue;
        const oozeClose = view.minions.some((minion) => minion.kind === "ooze" && Math.hypot(minion.x - candidate.x, minion.z - candidate.z) < 2.2);
        if (oozeClose) continue;
        cell = candidate;
        break;
      }
      const clear = cell !== null;
      if (!cell) {
        noted = { dist, clear, me, yaw: body.yaw, pose: body.pose };
      } else {
        const inner = Math.abs(cell.x) < 5.2 && Math.abs(cell.z) < 5.2;
        const reach = Math.hypot(cell.x - me.x, cell.z - me.z);
        noted = { dist, reach, inner, clear, cell, me, yaw: body.yaw, pose: body.pose };
        if (inner && clear && dist >= 1.5 && reach >= 1.25 && reach <= 3.05) {
          winding = { body, cell, me };
          break;
        }
        if (inner && clear && reach > 3.05 && reach < 8) {
          const px = -(cell.z - body.z);
          const pz = cell.x - body.x;
          const plen = Math.hypot(px, pz) || 1;
          const tx = cell.x + (px / plen) * 1.7;
          const tz = cell.z + (pz / plen) * 1.7;
          const len = Math.hypot(tx - me.x, tz - me.z) || 1;
          await evaluate(send, page, `window.__bipMove(${(tx - me.x) / len}, ${(tz - me.z) / len})`);
          await sleep(70);
          continue;
        }
      }
      }
      const dx = home.x - me.x;
      const dz = home.z - me.z;
      if (Math.hypot(dx, dz) > 0.8) {
        const len = Math.hypot(dx, dz) || 1;
        await evaluate(send, page, `window.__bipMove(${dx / len}, ${dz / len})`);
      } else await evaluate(send, page, `window.__bipMove(0,0)`);
      await sleep(80);
    }
    if (!winding) throw new Error(`rhino did not wind up on clear ground ${JSON.stringify(noted)}`);
    const windupShot = screenshot(send, page, path.join(dir, "windup.png"));
    await castAt(send, page, winding.cell.x, winding.cell.z);
    await windupShot;
    const raised = await bip(send, page);
    const wallTile = cellTile(raised.tiles, winding.cell.x, winding.cell.z);
    if (wallTile !== 2 && wallTile !== 12) {
      throw new Error(`wall missed tile ${wallTile} at ${JSON.stringify(winding.cell)}`);
    }
    await evaluate(send, page, `window.__bipRole("ember")`);
    await sleep(150);
    let sawCharge = false;
    let rubbleAt = null;
    let lastPose = "";
    const chase = Date.now();
    while (Date.now() - chase < 8000 && !rubbleAt) {
      const view = await bip(send, page);
      const body = view.minions.find((minion) => minion.id === winding.body.id);
      const own = cellTile(view.tiles, winding.cell.x, winding.cell.z);
      lastPose = `${own}:${body?.pose ?? "gone"}`;
      if (!sawCharge && body?.pose === "charge") {
        sawCharge = true;
        screenshot(send, page, path.join(dir, "charge.png")).catch(() => {});
      }
      if (own === 12) rubbleAt = { ...winding.cell };
      else rubbleAt = rubbleNear(view.tiles, winding.cell.x, winding.cell.z);
      if (!rubbleAt) await sleep(40);
    }
    if (!rubbleAt) throw new Error(`charge did not break the wall ${lastPose}`);
    winding.cell = rubbleAt;
    screenshot(send, page, path.join(dir, "rubble.png")).catch(() => {});
    await castAt(send, page, winding.cell.x, winding.cell.z);
    const melted = await waitLong(async () => (cellTile((await bip(send, page)).tiles, winding.cell.x, winding.cell.z) === 14 ? true : null), 1800, "").catch(() => null);
    if (!melted) {
      const me = (await bip(send, page)).players?.find((player) => player.local);
      const spare = me ? { x: me.x + 1.4, z: me.z } : winding.cell;
      await evaluate(send, page, `window.__bipRole("builder")`);
      await sleep(200);
      await castAt(send, page, spare.x, spare.z);
      await sleep(500);
      await evaluate(send, page, `window.__bipRole("shatter")`);
      await sleep(200);
      await castAt(send, page, spare.x, spare.z);
      await sleep(400);
      await evaluate(send, page, `window.__bipRole("ember")`);
      await sleep(200);
      await castAt(send, page, spare.x, spare.z);
      await waitLong(async () => (cellTile((await bip(send, page)).tiles, spare.x, spare.z) === 14 ? true : null), 3000, "rubble did not melt");
      winding.cell = spare;
    }
    await screenshot(send, page, path.join(dir, "magma.png"));
    await evaluate(send, page, `window.__bipRole("builder")`);
    await sleep(300);
    await moveTo(send, page, -2.2, 1.4);
    const charging = await waitLong(async () => {
      const view = await bip(send, page);
      const me = view.players?.find((player) => player.local);
      const body = view.minions.find((minion) => minion.kind === "rhino" && minion.pose === "charge");
      if (!body || !me) return null;
      return Math.hypot(body.x - me.x, body.z - me.z) < 3.1 ? body : null;
    }, 20000, "no rhino charged into hammer range");
    await castAt(send, page, charging.x, charging.z);
    await waitLong(async () => {
      const view = await bip(send, page);
      const body = view.minions.find((minion) => minion.id === charging.id);
      return body?.pose === "stun" ? body : null;
    }, 4000, "parry did not stun the rhino");
    await screenshot(send, page, path.join(dir, "parry.png"));
    const mud = await waitLong(async () => mudBesideGround(await bip(send, page)), 20000, "ooze left no mud");
    await nudgeTo(send, page, clampWorld(mud.ground.x), clampWorld(mud.ground.z + 1.5), 4000);
    await screenshot(send, page, path.join(dir, "mud.png"));
    const swallow = (await waitLong(async () => mudBesideGround(await bip(send, page)), 8000, "mud trail faded")).ground;
    await nudgeTo(send, page, clampWorld(swallow.x), clampWorld(swallow.z + 1.5), 3000);
    await evaluate(send, page, `window.__bipRole("builder")`);
    await sleep(250);
    await castAt(send, page, swallow.x, swallow.z);
    await waitLong(async () => (cellTile((await bip(send, page)).tiles, swallow.x, swallow.z) === 2 ? true : null), 3000, "swallow wall missing");
    await evaluate(send, page, `window.__bipRole("shatter")`);
    await sleep(200);
    await castAt(send, page, swallow.x, swallow.z);
    await waitLong(async () => {
      const tile = cellTile((await bip(send, page)).tiles, swallow.x, swallow.z);
      return tile === 18 || tile === 12 ? true : null;
    }, 4000, "mud did not swallow the rubble");
    const burn = await waitLong(async () => burnLane(await bip(send, page)), 8000, "no mud left to burn");
    const laneX = burn.far.x - burn.mud.x;
    const laneZ = burn.far.z - burn.mud.z;
    const laneLen = Math.hypot(laneX, laneZ) || 1;
    await nudgeTo(send, page, clampWorld(burn.far.x + (-laneZ / laneLen) * 1.6), clampWorld(burn.far.z + (laneX / laneLen) * 1.6), 4000);
    await evaluate(send, page, `window.__bipRole("builder")`);
    await sleep(200);
    await castAt(send, page, burn.far.x, burn.far.z);
    await waitLong(async () => (cellTile((await bip(send, page)).tiles, burn.far.x, burn.far.z) === 2 ? true : null), 3000, "burn wall missing");
    await evaluate(send, page, `window.__bipRole("shatter")`);
    await sleep(200);
    await castAt(send, page, burn.far.x, burn.far.z);
    const rubbleThere = await waitLong(async () => (cellTile((await bip(send, page)).tiles, burn.far.x, burn.far.z) === 12 ? true : null), 1200, "").catch(() => null);
    if (rubbleThere) {
      await evaluate(send, page, `window.__bipRole("ember")`);
      await sleep(150);
      await castAt(send, page, burn.far.x, burn.far.z);
    }
    await waitLong(async () => {
      const tiles = (await bip(send, page)).tiles;
      const hot = cellTile(tiles, burn.far.x, burn.far.z) === 14;
      const burned = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => cellTile(tiles, burn.far.x + dx, burn.far.z + dz) === 14);
      return hot && burned ? true : null;
    }, 7000, "").catch(() => null);
    await screenshot(send, page, path.join(dir, "burn.png"));
    await evaluate(send, page, `window.__bipRole("builder")`);
    await sleep(300);
    const blocked = (await bip(send, page)).minions.find((minion) => minion.kind === "ooze");
    if (blocked) {
      await evaluate(send, page, `window.__bipRole("builder")`);
      await sleep(200);
      await nudgeTo(send, page, clampWorld(blocked.x - 2.2), clampWorld(blocked.z), 4000);
      await castAt(send, page, blocked.x - 1.05, blocked.z);
    }
    await sleep(900);
    await screenshot(send, page, path.join(dir, "wall.png"));
    const opening = await bip(send, page);
    for (const rift of opening.rifts) {
      const spot = gridCenter(besideIndex(rift.cells[0]));
      const stand = standPoint(spot.x, spot.z);
      await moveTo(send, page, stand.x, stand.z, 0.9);
      await craftObsidian(send, page, spot.x, spot.z, rift.size === "large");
    }
    const done = await waitLong(async () => {
      const view = await bip(send, page);
      return view.victory ? view : null;
    }, 12000, "victory did not start");
    await sleep(600);
    await screenshot(send, page, path.join(dir, "victory.png"));
    const mp4 = await finishRecording(send, page, frames, dir, bare ? "beasts-bare.mp4" : "beasts-phone.mp4");
    if (!bare) {
      for (const name of ["windup.png", "charge.png", "rubble.png", "magma.png", "parry.png", "mud.png", "burn.png", "wall.png", "victory.png"]) {
        await copyFile(path.join(dir, name), path.join(ARTIFACTS, `beast-${name}`));
      }
    }
    await copyFile(mp4, path.join(ARTIFACTS, bare ? "beasts-bare.mp4" : "beasts-phone.mp4"));
    const report = { frames: frames.length, victory: done.victory, seen: done.seen, hud: await hud(send, page) };
    await writeFile(path.join(dir, "hud.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
    kept = true;
    } finally {
      if (!kept && frames.length > 10) {
        const mp4 = await finishRecording(send, page, frames, dir, bare ? "beasts-bare.mp4" : "beasts-phone.mp4");
        await copyFile(mp4, path.join(ARTIFACTS, bare ? "beasts-bare.mp4" : "beasts-phone.mp4"));
        console.log(JSON.stringify({ partial: true, frames: frames.length }));
      }
    }
  });
}

async function proof() {
  const dir = path.join(EVIDENCE, "beasts-proof");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const room = "PROOF01";
  await withChrome(async (send) => {
    const page = await openPage(send, `http://127.0.0.1:5173/?room=${room}&role=builder&drive=1`);
    await waitFor(async () => {
      const hudState = await hud(send, page);
      return hudState.room.includes(room) && hudState.count === "1/4" ? hudState : null;
    });
    const frames = [];
    await record(send, page, frames);
    const viewOf = async () => bip(send, page);
    await moveTo(send, page, 4.8, -2, 0.4);
    const winding = await waitLong(async () => {
      const view = await viewOf();
      const rhino = view?.minions?.find((minion) => minion.id === 1 && minion.pose === "windup");
      return rhino && cellTile(view.tiles, 3.5, -0.5) === 16 ? rhino : null;
    }, 8000, "rhino was not winding up at the obsidian");
    await sleep(400);
    await screenshot(send, page, path.join(dir, "windup.png"));
    const stunned = await waitLong(async () => {
      const view = await viewOf();
      const rhino = view?.minions?.find((minion) => minion.id === 1 && minion.pose === "stun");
      return rhino && cellTile(view.tiles, 3.5, -0.5) === 16 ? rhino : null;
    }, 8000, "obsidian hit did not stun the rhino");
    await moveTo(send, page, 6, -1.3, 0.4);
    await sleep(300);
    await screenshot(send, page, path.join(dir, "obsidian.png"));
    await moveTo(send, page, -4.8, -2.2, 0.45);
    await moveTo(send, page, -4.8, -0.2, 0.4);
    const blocked = await waitLong(async () => {
      const view = await viewOf();
      const ooze = view?.minions?.find((minion) => minion.id === 2);
      if (!ooze || cellTile(view.tiles, -3.5, 1.5) !== 2) return null;
      return ooze.x > -4.85 && ooze.x < -3.9 && Math.abs(ooze.z - 1.5) < 0.6 ? ooze : null;
    }, 8000, "ooze did not stop at the wall");
    await sleep(500);
    await screenshot(send, page, path.join(dir, "wall.png"));
    await moveTo(send, page, 5.5, -1.5, 0.45);
    await moveTo(send, page, 5.5, 7, 0.4);
    const lava = await viewOf();
    if (cellTile(lava.tiles, 5.5, 5.5) !== 14) throw new Error(`cool magma was tile ${cellTile(lava.tiles, 5.5, 5.5)} on arrival`);
    await screenshot(send, page, path.join(dir, "lava.png"));
    const crust = await waitLong(async () => {
      const view = await viewOf();
      return cellTile(view.tiles, 5.5, 5.5) === 15 ? view : null;
    }, 8000, "heat 50 magma did not become crust");
    await sleep(300);
    await screenshot(send, page, path.join(dir, "crust.png"));
    await moveTo(send, page, 5.5, -3.6, 0.4);
    const mud = await viewOf();
    if (cellTile(mud.tiles, 5.5, -5.5) !== 18) throw new Error(`mud was tile ${cellTile(mud.tiles, 5.5, -5.5)} on arrival`);
    await screenshot(send, page, path.join(dir, "mud.png"));
    const burned = await waitLong(async () => {
      const view = await viewOf();
      return cellTile(view.tiles, 5.5, -5.5) === 14 && cellTile(view.tiles, 4.5, -5.5) === 14 ? view : null;
    }, 8000, "heat 90 magma did not burn the mud");
    await sleep(300);
    await screenshot(send, page, path.join(dir, "burn.png"));
    const mp4 = await finishRecording(send, page, frames, dir, "beasts-proof.mp4");
    for (const name of ["windup.png", "obsidian.png", "wall.png", "lava.png", "crust.png", "mud.png", "burn.png"]) {
      await copyFile(path.join(dir, name), path.join(ARTIFACTS, `proof-${name}`));
    }
    await copyFile(mp4, path.join(ARTIFACTS, "beasts-proof.mp4"));
    const report = {
      room,
      flag: "BIP_BEAST_PROOF=1",
      frames: frames.length,
      winding,
      stunned,
      blocked,
      crust: cellTile(crust.tiles, 5.5, 5.5),
      burned: cellTile(burned.tiles, 5.5, -5.5),
      hud: await hud(send, page),
    };
    await writeFile(path.join(dir, "hud.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  });
}

const SHEET = [
  ["sil-builder", "岳坤"],
  ["sil-shatter", "裂川"],
  ["sil-ember", "焰璃"],
  ["aim-builder", "岳坤瞄準"],
  ["cast-builder", "岳坤施放"],
  ["wall", "牆升起"],
  ["quench", "壓漿冷卻"],
  ["aim-shatter", "裂川瞄準"],
  ["cast-shatter", "裂川施放"],
  ["rubble", "碎石噴飛"],
  ["miss", "錯過接工"],
  ["aim-ember", "焰璃瞄準"],
  ["cast-ember", "焰璃施放"],
  ["ignite", "點燃"],
  ["magma-hot", "高熱岩漿"],
  ["magma-cool", "低熱岩漿"],
  ["handoff", "接工黑曜"],
  ["parry", "鎮山彈反"],
  ["ground", "平地"],
  ["shell", "冷岩殼"],
  ["obsidian", "黑曜石牆"],
  ["obsidian-rubble", "黑曜碎石"],
  ["mud", "濁泥"],
  ["pure", "淨土"],
  ["rift-small", "小裂口"],
  ["rift-large", "大裂口"],
  ["rift-sealed", "封住的裂口"],
  ["grunt", "一般怪"],
  ["rhino", "撼山犀"],
  ["ooze", "濁泥怪"],
  ["windup", "蓄力衝鋒線"],
  ["stun", "暈眩"],
  ["hurt", "受傷"],
  ["ash", "死亡"],
  ["rift-warn", "裂口預警"],
  ["mud-trail", "濁泥軌跡"],
];

async function sheet() {
  const dir = path.join(EVIDENCE, "readability");
  await mkdir(dir, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  await withChrome(async (send) => {
    const page = await openPage(send, "http://127.0.0.1:5173/?pose=ground");
    await sleep(700);
    for (const [id] of SHEET) {
      await send("Page.navigate", { url: `http://127.0.0.1:5173/?pose=${id}` }, page);
      const hold = id === "quench" || id === "ignite" || id === "parry" || id === "handoff" ? 340 : 220;
      await sleep(hold);
      await screenshot(send, page, path.join(dir, `${id}.png`));
    }
  });
  const script = `
import json, os
from PIL import Image, ImageDraw, ImageFont
src = ${JSON.stringify(dir)}
cells = json.loads(${JSON.stringify(JSON.stringify(SHEET))})
font = ImageFont.load_default()
tile_w, tile_h = 390, 844
cols = 6
rows = (len(cells) + cols - 1) // cols
labeled = Image.new("RGB", (cols * tile_w, rows * (tile_h + 28)), (24, 22, 20))
bare = Image.new("RGB", (cols * tile_w, rows * tile_h), (24, 22, 20))
draw = ImageDraw.Draw(labeled)
for i, (name, title) in enumerate(cells):
  im = Image.open(os.path.join(src, name + ".png")).convert("RGB").resize((tile_w, tile_h))
  c, r = i % cols, i // cols
  labeled.paste(im, (c * tile_w, r * (tile_h + 28) + 28))
  bare.paste(im, (c * tile_w, r * tile_h))
  draw.text((c * tile_w + 8, r * (tile_h + 28) + 6), title, fill=(245, 240, 230), font=font)
labeled.save(os.path.join(src, "board.png"))
bare.save(os.path.join(src, "board-bare.png"))
gray = labeled.convert("L").convert("RGB")
gray.save(os.path.join(src, "board-gray.png"))
print(labeled.size)
`;
  const py = path.join(dir, "compose.py");
  await writeFile(py, script);
  execFileSync("python3", [py], { stdio: "inherit" });
  await copyFile(path.join(dir, "board.png"), path.join(ARTIFACTS, "board.png"));
  await copyFile(path.join(dir, "board-gray.png"), path.join(ARTIFACTS, "board-gray.png"));
  await copyFile(path.join(dir, "board-bare.png"), path.join(ARTIFACTS, "board-bare.png"));
  for (const name of ["sil-builder", "sil-shatter", "sil-ember"]) {
    await copyFile(path.join(dir, `${name}.png`), path.join(ARTIFACTS, `${name}.png`));
  }
  console.log(JSON.stringify({ cells: SHEET.length, dir }));
}

const command = process.argv[2];
const commands = { doctor, "two-players": twoPlayers, move: moveStick, skill: skillButton, play, fps, combos, cycle, rifts, beasts, proof, sheet };
const run = commands[command];
if (!run) {
  console.error("usage: drive.mjs doctor|two-players|move|skill|play|fps|combos|cycle|rifts|beasts|proof|sheet");
  process.exit(2);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
