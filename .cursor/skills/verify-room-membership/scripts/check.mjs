import { spawnSync } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const mode = process.argv[2] === "broken" ? "broken" : "pass";
const config = mode === "broken" ? "RoomMembershipBroken.cfg" : "RoomMembership.cfg";
const jar = path.join(root, "tools", "tla2tools.jar");

const meta = "/tmp/verify-room-membership";
const result = spawnSync(
  "java",
  ["-Xmx512m", "-cp", jar, "tlc2.TLC", "-workers", "1", "-metadir", meta, "-config", config, "RoomMembership.tla"],
  { cwd: root, encoding: "utf8" },
);

const leftovers = await readdir(root);
await Promise.all(
  leftovers
    .filter((name) => name.startsWith("RoomMembership_TTrace_") || name === "states")
    .map((name) => rm(path.join(root, name), { recursive: true, force: true })),
);

process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
