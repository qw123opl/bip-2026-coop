import { startGameServer } from "./server.ts";

const host = process.env.HOST;
const portRaw = process.env.PORT;

if (!host || !portRaw) {
  console.error("HOST and PORT are required. The dev script sets them; see .env.example.");
  process.exit(1);
}

const port = Number(portRaw);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error("PORT must be an integer from 1 to 65535.");
  process.exit(1);
}

const running = await startGameServer({ host, port });
console.log(`game server listening on ${host}:${running.port}`);

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  running.close().then(
    () => process.exit(0),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
