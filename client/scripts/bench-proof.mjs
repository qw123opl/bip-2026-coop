import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { WebSocket } = require(path.join(repoRoot, "node_modules/ws"));

const PAGE_URL = process.env.BENCH_URL ?? "http://127.0.0.1:5173/bench.html";
const CDP_PORT = Number(process.env.BENCH_CDP ?? "9334");
const shotsOnly = process.argv.includes("--shots");
const skipRecord = process.argv.includes("--no-record");
const OUT = process.env.BENCH_OUT ?? "/tmp/verify-bip/evidence/bench";
const ARTIFACTS = "/opt/cursor/artifacts";

const logs = [];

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
  await mkdir("/tmp/verify-bip/bench-chrome", { recursive: true });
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
      `--user-data-dir=/tmp/verify-bip/bench-chrome`,
    ],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 50; i += 1) {
    try {
      const version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((res) => res.json());
      const ws = new WebSocket(version.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
      });
      return { ws, chrome };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  chrome.kill("SIGKILL");
  throw new Error("chrome debugging port did not open");
}

async function openPage(send, width, height) {
  const created = await send("Target.createBrowserContext");
  const target = await send("Target.createTarget", { url: "about:blank", browserContextId: created.browserContextId });
  const attached = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const sessionId = attached.sessionId;
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }, sessionId);
  await send("Page.navigate", { url: PAGE_URL }, sessionId);
  return sessionId;
}

async function evaluate(send, sessionId, expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function waitFor(read, timeoutMs, label) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function screenshot(send, sessionId, file) {
  const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(shot.data, "base64"));
}

function meanAbsDiff(a, b) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

async function ready(send, sessionId) {
  return waitFor(async () => {
    const state = await evaluate(
      send,
      sessionId,
      `window.__bench ? ({ census: window.__bench.census(), height: window.__bench.pixelHeight(), text: document.querySelector("#census")?.textContent, hint: document.querySelector("#turn-hint")?.hidden, chrome: document.querySelector("#chrome-stats")?.textContent }) : null`,
    );
    if (!state || state.census.players !== 4 || state.census.minions !== 4 || state.census.bosses !== 1) return null;
    if (!String(state.chrome).includes("inner ") || !String(state.chrome).includes("visual ") || !String(state.chrome).includes("網址列")) return null;
    return state;
  }, 15000, "bench scene");
}

async function click(send, sessionId, selector) {
  const ok = await evaluate(send, sessionId, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`missing ${selector}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
}

function watchConsole(send, sessionId) {
  send.on((message) => {
    if (message.sessionId && message.sessionId !== sessionId) return;
    if (message.method === "Runtime.exceptionThrown") logs.push(JSON.stringify(message.params.exceptionDetails));
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      logs.push(JSON.stringify(message.params.args));
    }
  });
}

async function shots(send, sessionId) {
  await evaluate(send, sessionId, `window.__bench.pause(true)`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const heightA = await evaluate(send, sessionId, `window.__bench.pixelHeight()`);
  await screenshot(send, sessionId, path.join(OUT, "portrait.png"));
  await click(send, sessionId, '[data-cam="closeC"]');
  const heightB = await evaluate(send, sessionId, `window.__bench.pixelHeight()`);
  const before = await evaluate(send, sessionId, `window.__bench.patch()`);
  await screenshot(send, sessionId, path.join(OUT, "camera.png"));
  await click(send, sessionId, '[data-tex="1024"]');
  const afterTex = await evaluate(send, sessionId, `window.__bench.patch()`);
  const texDiff = meanAbsDiff(before, afterTex);
  await screenshot(send, sessionId, path.join(OUT, "texture.png"));
  await click(send, sessionId, '[data-mat="standard"]');
  const afterMat = await evaluate(send, sessionId, `window.__bench.patch()`);
  const matDiff = meanAbsDiff(afterTex, afterMat);
  await screenshot(send, sessionId, path.join(OUT, "material.png"));
  await evaluate(send, sessionId, `window.__bench.pause(false)`);
  const moved = await waitFor(async () => {
    const first = await evaluate(send, sessionId, `window.__bench.positions()`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const second = await evaluate(send, sessionId, `window.__bench.positions()`);
    const delta = Math.hypot(second[0].x - first[0].x, second[0].z - first[0].z);
    return delta > 0.05 ? delta : null;
  }, 4000, "player motion");
  return { texDiff, matDiff, heightA, heightB, moved, patch: before.length };
}

function parseMarkdown(text) {
  return text
    .split("\n")
    .slice(2)
    .filter((line) => line.startsWith("|"))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
}

async function runMatrix(send, sessionId) {
  await evaluate(send, sessionId, `window.__bench.pause(false); document.querySelector("#run-matrix").click()`);
  const started = Date.now();
  const done = await waitFor(async () => {
    const state = await evaluate(
      send,
      sessionId,
      `({ rows: document.querySelectorAll("#matrix tbody tr").length, progress: document.querySelector("#progress")?.textContent, md: document.querySelector("#result-md")?.textContent ?? "" })`,
    );
    if (state.rows === 60 && state.progress.includes("完成") && state.md.includes("| 15000 |")) return state;
    return null;
  }, 12 * 60 * 1000, "matrix");
  const table = await evaluate(
    send,
    sessionId,
    `[...document.querySelectorAll("#matrix tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent.trim()))`,
  );
  const parsed = parseMarkdown(done.md);
  if (parsed.length !== table.length) throw new Error(`markdown rows ${parsed.length} table ${table.length}`);
  for (let i = 0; i < table.length; i += 1) {
    const a = table[i].join("|");
    const b = parsed[i].join("|");
    if (a !== b) throw new Error(`row ${i} table ${a} markdown ${b}`);
  }
  await click(send, sessionId, "#copy-results");
  const copied = await evaluate(send, sessionId, `document.querySelector("#copy-state")?.textContent`);
  await evaluate(send, sessionId, `document.querySelector("#table-wrap")?.scrollIntoView?.() || document.querySelector("#matrix").scrollIntoView()`);
  await screenshot(send, sessionId, path.join(OUT, "matrix.png"));
  await writeFile(path.join(repoRoot, "docs/tickets/bench-matrix.md"), `# 矩陣結果\n\n這是 VM 軟體渲染的數字，只用來確認 60 組流程。不是手機實測。\n\n${done.md}\n`);
  return { seconds: (Date.now() - started) / 1000, rows: table.length, copied, fps: table[0][4] };
}

async function encode(frames, seconds, file) {
  const dir = path.join(OUT, "frames");
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < frames.length; i += 1) {
    await writeFile(path.join(dir, `frame-${String(i).padStart(4, "0")}.jpg`), frames[i]);
  }
  execFileSync(
    "ffmpeg",
    ["-y", "-framerate", String(frames.length / seconds), "-i", path.join(dir, "frame-%04d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file],
    { stdio: "inherit" },
  );
}

async function controlsInside(send, sessionId) {
  return evaluate(
    send,
    sessionId,
    `(() => {
      function box(el) {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      }
      const stick = box(document.querySelector("#stick"));
      const skills = box(document.querySelector("#skills"));
      const w = window.innerWidth;
      const h = window.innerHeight;
      const inside = (r) => r.left >= 0 && r.top >= 0 && r.right <= w + 0.5 && r.bottom <= h + 0.5 && r.width > 40 && r.height > 40;
      return { stick, skills, inside: inside(stick) && inside(skills), hintHidden: document.querySelector("#turn-hint").hidden, chrome: document.querySelector("#chrome-stats").textContent };
    })()`,
  );
}

async function main() {
  await mkdir(OUT, { recursive: true });
  await mkdir(ARTIFACTS, { recursive: true });
  const { ws, chrome } = await launchChrome();
  const send = sender(ws);
  try {
    const wide = await openPage(send, 844, 390);
    watchConsole(send, wide);
    await ready(send, wide);
    const layout = await controlsInside(send, wide);
    await screenshot(send, wide, path.join(OUT, "landscape.png"));
    await click(send, wide, "#go-fullscreen");
    const fullscreen = await evaluate(send, wide, `document.querySelector("#chrome-stats")?.textContent ?? ""`);
    const portrait = await openPage(send, 390, 844);
    watchConsole(send, portrait);
    const booted = await ready(send, portrait);
    const frames = [];
    const recordStarted = Date.now();
    if (!shotsOnly && !skipRecord) {
      send.on((message) => {
        if (message.method !== "Page.screencastFrame") return;
        if (message.sessionId && message.sessionId !== portrait) return;
        frames.push(Buffer.from(message.params.data, "base64"));
        send("Page.screencastFrameAck", { sessionId: message.params.sessionId }, portrait).catch(() => undefined);
      });
      await send("Page.startScreencast", { format: "jpeg", quality: 48, everyNthFrame: 12 }, portrait);
    }
    const portraitShot = await shots(send, portrait);
    let matrix = null;
    if (!shotsOnly) {
      matrix = await runMatrix(send, portrait);
      if (!skipRecord) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await send("Page.stopScreencast", {}, portrait);
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }
    layout.fullscreen = fullscreen;
    if (frames.length > 0) {
      const seconds = Math.max(1, (Date.now() - recordStarted) / 1000);
      const mp4 = path.join(ARTIFACTS, "bench-phone.mp4");
      await encode(frames, seconds, mp4);
    }
    for (const name of ["portrait", "texture", "material", "camera", "landscape", "matrix"]) {
      try {
        await copyFile(path.join(OUT, `${name}.png`), path.join(ARTIFACTS, `bench-${name}.png`));
      } catch {
        continue;
      }
    }
    const report = { booted, portraitShot, layout, matrix, logs, url: PAGE_URL };
    await writeFile(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ texDiff: portraitShot.texDiff, matDiff: portraitShot.matDiff, heightA: portraitShot.heightA, heightB: portraitShot.heightB, moved: portraitShot.moved, layoutInside: layout.inside, hintHidden: layout.hintHidden, matrix: matrix?.rows ?? 0, logs: logs.length }));
    if (portraitShot.texDiff < 4) throw new Error(`texture diff ${portraitShot.texDiff}`);
    if (portraitShot.matDiff < 0.5) throw new Error(`material diff ${portraitShot.matDiff}`);
    if (!(portraitShot.heightB > portraitShot.heightA + 5)) throw new Error(`pixel height ${portraitShot.heightA} -> ${portraitShot.heightB}`);
    if (!layout.inside) throw new Error(`controls clipped ${JSON.stringify(layout)}`);
    if (layout.hintHidden !== true) throw new Error("landscape still shows the turn hint");
    if (!String(layout.chrome).includes("inner ") || !String(layout.chrome).includes("網址列")) throw new Error("missing chrome stats");
    if (booted.hint !== false) throw new Error("portrait turn hint was hidden");
    if (logs.length > 0) throw new Error(logs.join("\n"));
    if (!shotsOnly && matrix?.rows !== 60) throw new Error("matrix did not finish");
  } finally {
    ws.close();
    chrome.kill("SIGKILL");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
