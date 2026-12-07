import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { appendFile, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import { randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const { WebSocket } = require(path.join(repoRoot, "node_modules/ws"));

const RUN = "/tmp/verify-bip";
const STORE = process.env.PLAYTEST_STORE ?? "/cursor/stores/self/playtest-url.txt";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const once = process.argv.includes("--once");
const minutes = once ? 0 : Number(process.env.PLAYTEST_MINUTES ?? "60");

if (!Number.isFinite(minutes) || minutes < 0 || minutes > 24 * 60) {
  console.error("PLAYTEST_MINUTES must be a number from 0 to 1440");
  process.exit(2);
}

const children = [];

function portBusy(port) {
  return new Promise((resolve) => {
    const socket = http.request({ host: "127.0.0.1", port, method: "GET", path: "/", timeout: 300 }, (res) => {
      res.resume();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.end();
  });
}

function spawnLogged(file, command, args, env) {
  const logPath = path.join(RUN, file);
  const child = spawn(command, args, {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stream = createWriteStream(logPath);
  child.stdout.pipe(stream);
  child.stderr.pipe(stream);
  children.push(child.pid);
  return { child, logPath, pid: child.pid };
}

function stopAll(signal) {
  for (const pid of children) {
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        continue;
      }
    }
  }
}

let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  stopAll("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 400));
  stopAll("SIGKILL");
}

process.on("SIGINT", () => {
  cleanup().then(() => process.exit(130));
});
process.on("SIGTERM", () => {
  cleanup().then(() => process.exit(143));
});

async function waitFor(read, timeoutMs, label) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function localStatus(hostHeader) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port: 5173, path: "/", timeout: 2000, headers: { Host: hostHeader } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", () => resolve(0));
    req.on("timeout", () => {
      req.destroy();
      resolve(0);
    });
  });
}

function healthOk() {
  return new Promise((resolve) => {
    const req = http.get("http://127.0.0.1:8787/health", { timeout: 1000 }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve(res.statusCode === 200 && body.trim() === "ok"));
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function roomCode() {
  let code = "";
  for (let i = 0; i < 4; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

function roleUrl(origin, room, role) {
  return `${origin}/?room=${room}&role=${role}`;
}

function card(origin, room, close, page, ws) {
  return [
    `shatter=${roleUrl(origin, room, "shatter")}`,
    `ember=${roleUrl(origin, room, "ember")}`,
    `builder=${roleUrl(origin, room, "builder")}`,
    `page=${page} ws=${ws}`,
    `room=${room}`,
    `close=${close}`,
    "",
  ].join("\n");
}

function lookupAddress(address) {
  return (_hostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    if (options.all) callback(null, [{ address, family: 4 }]);
    else callback(null, address, 4);
  };
}

async function publicPage(host, address) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        host,
        servername: host,
        path: "/",
        timeout: 15000,
        lookup: lookupAddress(address),
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("page timeout"));
    });
  });
}

function publicWelcome(host, room, address) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`wss://${host}/ws`, {
      handshakeTimeout: 15000,
      lookup: lookupAddress(address),
    });
    const timer = setTimeout(() => {
      ws.terminate();
      resolve("missing");
    }, 15000);
    ws.once("open", () => {
      ws.send(JSON.stringify({ t: "join", room, role: "shatter" }));
    });
    ws.once("message", (raw) => {
      clearTimeout(timer);
      let kind = "missing";
      try {
        const message = JSON.parse(raw.toString());
        if (message.t === "welcome" && message.room === room) kind = "welcome";
      } catch {
        kind = "missing";
      }
      ws.close();
      resolve(kind);
    });
    ws.once("error", () => {
      clearTimeout(timer);
      resolve("missing");
    });
  });
}

async function resolve4(host) {
  dns.setServers(["1.1.1.1"]);
  const started = Date.now();
  let last = "dns";
  while (Date.now() - started < 90000) {
    try {
      const addresses = await dns.promises.resolve4(host);
      if (addresses[0]) return addresses[0];
    } catch (error) {
      last = error instanceof Error ? error.code ?? error.message : "dns";
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`1.1.1.1 resolve4 failed: ${last}`);
}

async function probe(host, room) {
  const address = await resolve4(host);
  const page = await publicPage(host, address);
  const ws = page === 200 ? await publicWelcome(host, room, address) : "missing";
  return { page, ws };
}

async function main() {
  await mkdir(RUN, { recursive: true });
  if ((await portBusy(5173)) || (await portBusy(8787))) {
    console.error("refuse: 5173 or 8787 is already in use");
    process.exit(1);
  }
  const built = spawn("npm", ["run", "build", "-w", "@bip/client"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  const buildCode = await new Promise((resolve) => built.once("exit", resolve));
  if (buildCode !== 0) process.exit(buildCode ?? 1);

  const tool = spawn("node", [path.join(repoRoot, ".cursor/skills/verify-bip/scripts/tools.mjs"), "cloudflared"], {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const cloudflared = await new Promise((resolve, reject) => {
    let out = "";
    tool.stdout.on("data", (chunk) => {
      out += chunk;
    });
    tool.once("error", reject);
    tool.once("exit", (code) => {
      if (code !== 0) reject(new Error("cloudflared install failed"));
      else resolve(out.trim().split("\n").at(-1));
    });
  });

  const server = spawnLogged("playtest-server.log", "npm", ["run", "start", "-w", "@bip/server"], {
    HOST: "127.0.0.1",
    PORT: "8787",
  });
  await writeFile(path.join(RUN, "playtest-server.pid"), String(server.pid));
  await waitFor(healthOk, 20000, "game server health");

  const tunnel = spawnLogged(
    "cloudflared.log",
    cloudflared,
    ["tunnel", "--url", "http://127.0.0.1:5173", "--no-autoupdate"],
    {},
  );
  await writeFile(path.join(RUN, "cloudflared.pid"), String(tunnel.pid));
  const origin = await waitFor(async () => {
    const log = await readFile(tunnel.logPath, "utf8").catch(() => "");
    if (/status 429|provisioning failed/i.test(log)) {
      throw new Error("cloudflared quick tunnel was rate limited");
    }
    if (!log.includes("Registered tunnel connection")) return null;
    const match = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    return match ? match[0] : null;
  }, 40000, "cloudflared hostname");
  const host = new URL(origin).host;

  const preview = spawnLogged(
    "preview.log",
    "npm",
    ["run", "preview", "-w", "@bip/client", "--", "--strictPort"],
    { BIP_ALLOWED_HOSTS: host, PORT: "8787", HOST: "127.0.0.1" },
  );
  await writeFile(path.join(RUN, "preview.pid"), String(preview.pid));
  await waitFor(async () => (await localStatus(host)) === 200, 20000, "vite preview");

  const room = roomCode();
  const close = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  const first = await probe(host, room);
  await writeFile(STORE, card(origin, room, close, first.page, first.ws));
  await chmod(STORE, 0o600);
  console.log(`page=${first.page} ws=${first.ws} room=${room} close=${close}`);
  if (first.page !== 200 || first.ws !== "welcome") {
    throw new Error(`playtest health failed page=${first.page} ws=${first.ws}`);
  }
  if (once) return;

  const closeAt = Date.parse(close);
  while (Date.now() + 1000 < closeAt) {
    const waitMs = Math.min(5 * 60 * 1000, closeAt - Date.now());
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    if (Date.now() >= closeAt) break;
    const next = await probe(host, room);
    const line = `${new Date().toISOString()} page=${next.page} ws=${next.ws}\n`;
    await appendFile(STORE, line);
    console.log(line.trim());
  }
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  const text = error instanceof Error ? error.message : String(error);
  console.error(text.replace(/[a-z0-9-]+\.trycloudflare\.com/gi, "<tunnel-host>"));
} finally {
  await cleanup();
  if (failed) process.exit(1);
}
