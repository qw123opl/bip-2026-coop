import { spawnSync } from "node:child_process";
import { chmod, mkdir } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";

const binDir = "/tmp/verify-bip/bin";
const arch = process.arch === "arm64" ? "arm64" : "x64";
const cloudArch = arch === "arm64" ? "arm64" : "amd64";
const tools = {
  gitleaks: {
    file: "gitleaks",
    url: `https://github.com/gitleaks/gitleaks/releases/download/v8.30.0/gitleaks_8.30.0_linux_${arch}.tar.gz`,
    archive: "tar.gz",
  },
  cloudflared: {
    file: "cloudflared",
    url: `https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-linux-${cloudArch}`,
    archive: "bin",
  },
};

const name = process.argv[2];
const tool = tools[name];
if (!tool) {
  console.error("usage: tools.mjs gitleaks|cloudflared");
  process.exit(2);
}

const dest = path.join(binDir, tool.file);
await mkdir(binDir, { recursive: true });
if (spawnSync(dest, ["--version"], { stdio: "ignore" }).status !== 0) {
  const response = await fetch(tool.url);
  if (!response.ok || !response.body) {
    throw new Error(`download ${tool.url} failed: ${response.status}`);
  }
  if (tool.archive === "bin") {
    await pipeline(response.body, createWriteStream(dest));
    await chmod(dest, 0o755);
  } else {
    const archive = path.join(binDir, `${tool.file}.tar.gz`);
    await pipeline(response.body, createWriteStream(archive));
    const extracted = spawnSync("tar", ["-xzf", archive, "-C", binDir, tool.file], { stdio: "inherit" });
    if (extracted.status !== 0) process.exit(extracted.status ?? 1);
    await chmod(dest, 0o755);
  }
}
if (spawnSync(dest, ["--version"], { stdio: "ignore" }).status !== 0) {
  throw new Error(`${dest} does not run`);
}
console.log(dest);
