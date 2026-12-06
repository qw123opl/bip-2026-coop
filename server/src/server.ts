import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  MAX_PLAYERS,
  SKILL_FLASH_TICKS,
  TICK_RATE,
  isSkillSlot,
  stepMovement,
  type ClientMessage,
  type PlayerState,
  type ServerMessage,
  type SkillSlot,
} from "@bip/shared";

const ROOM_PATTERN = /^[A-Za-z0-9]{2,8}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_INPUTS_PER_SEC = 60;
export const RESUME_GRACE_MS = 5_000;

const SPAWNS: ReadonlyArray<{ x: number; z: number }> = [
  { x: -1.15, z: 0.35 },
  { x: 1.15, z: 0.35 },
  { x: -1.15, z: -1.45 },
  { x: 1.15, z: -1.45 },
];

type Command = { seq: number; x: number; z: number };

type Player = {
  id: string;
  /** Unguessable reconnect secret. Not included in shared snapshots. */
  token: string;
  ws: WebSocket;
  roomCode: string;
  x: number;
  z: number;
  yaw: number;
  color: number;
  /** Highest command seq already simulated. Sent back as ack. */
  seq: number;
  /** Highest command seq accepted into the queue (may still be unsimulated). */
  accepted: number;
  queue: Command[];
  skill: 0 | SkillSlot;
  skillUntil: number;
  inputsInWindow: number;
  windowStarted: number;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
};

type Room = {
  code: string;
  tick: number;
  players: Map<string, Player>;
};

export type RunningServer = {
  port: number;
  close: () => Promise<void>;
};

export function startGameServer(options: { host: string; port: number }): Promise<RunningServer> {
  const rooms = new Map<string, Room>();
  const pendingRemoves = new Set<ReturnType<typeof setTimeout>>();
  let stopped = false;

  const httpServer = createServer((req, res) => handleHttp(req, res));
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws",
    maxPayload: 8 * 1024,
    perMessageDeflate: false,
  });

  wss.on("connection", (ws) => {
    let player: Player | null = null;

    ws.on("error", () => {
      ws.close();
    });

    ws.on("message", (data) => {
      const msg = parseClientMessage(data);
      if (!msg) return;
      if (!player) {
        if (msg.t !== "join") return;
        player = handleJoin(ws, msg);
        return;
      }
      if (msg.t === "input") applyInput(player, msg);
      else if (msg.t === "skill") applySkill(player, msg);
    });

    ws.on("close", () => {
      if (stopped || !player || player.ws !== ws) return;
      scheduleRemove(player, ws);
    });
  });

  const timer = setInterval(tick, 1000 / TICK_RATE);

  function handleJoin(ws: WebSocket, msg: Extract<ClientMessage, { t: "join" }>): Player | null {
    if (msg.room !== undefined && normalizeRoom(msg.room) === null) {
      send(ws, { t: "reject", reason: "bad_room" });
      return null;
    }
    const code = normalizeRoom(msg.room) ?? createRoomCode();
    const room = getOrCreateRoom(code);
    const resume = sanitizeResume(msg.resume);
    if (resume) {
      const existing = findByToken(room, resume);
      if (existing) {
        cancelRemove(existing);
        const previous = existing.ws;
        existing.ws = ws;
        existing.queue.length = 0;
        existing.seq = 0;
        existing.accepted = 0;
        if (previous !== ws) previous.close();
        sendWelcome(existing, room);
        return existing;
      }
    }
    if (room.players.size >= MAX_PLAYERS) {
      send(ws, { t: "reject", reason: "full" });
      return null;
    }
    const spawn = SPAWNS[room.players.size] ?? SPAWNS[0];
    const created: Player = {
      id: randomUUID(),
      token: randomBytes(32).toString("hex"),
      ws,
      roomCode: room.code,
      x: spawn.x,
      z: spawn.z,
      yaw: Math.atan2(-spawn.x, -spawn.z),
      color: allocColor(room),
      seq: 0,
      accepted: 0,
      queue: [],
      skill: 0,
      skillUntil: 0,
      inputsInWindow: 0,
      windowStarted: Date.now(),
      disconnectTimer: null,
    };
    room.players.set(created.id, created);
    sendWelcome(created, room);
    return created;
  }

  function applyInput(player: Player, msg: Extract<ClientMessage, { t: "input" }>): void {
    if (!allowInput(player)) return;
    if (!Number.isInteger(msg.seq) || msg.seq <= player.accepted || msg.seq > 1_000_000_000) return;
    if (!Number.isFinite(msg.x) || !Number.isFinite(msg.z)) return;
    if (player.queue.length >= 30) return;
    player.accepted = msg.seq;
    player.queue.push({ seq: msg.seq, x: msg.x, z: msg.z });
  }

  function applySkill(player: Player, msg: Extract<ClientMessage, { t: "skill" }>): void {
    if (!allowInput(player)) return;
    const room = rooms.get(player.roomCode);
    if (!room) return;
    player.skill = msg.slot;
    player.skillUntil = room.tick + SKILL_FLASH_TICKS;
  }

  function allowInput(player: Player): boolean {
    const now = Date.now();
    if (now - player.windowStarted >= 1000) {
      player.windowStarted = now;
      player.inputsInWindow = 0;
    }
    player.inputsInWindow += 1;
    return player.inputsInWindow <= MAX_INPUTS_PER_SEC;
  }

  function tick(): void {
    for (const room of rooms.values()) {
      room.tick += 1;
      for (const player of room.players.values()) {
        const command = player.queue[player.queue.length - 1];
        player.queue.length = 0;
        if (command) {
          const next = stepMovement(player.x, player.z, player.yaw, command.x, command.z);
          player.x = next.x;
          player.z = next.z;
          player.yaw = next.yaw;
          player.seq = command.seq;
        }
        if (player.skill !== 0 && room.tick >= player.skillUntil) player.skill = 0;
      }
      const states = snapshotPlayers(room);
      for (const player of room.players.values()) {
        const message: ServerMessage = {
          t: "snapshot",
          tick: room.tick,
          ack: player.seq,
          players: states,
        };
        send(player.ws, message);
      }
    }
  }

  function scheduleRemove(player: Player, ws: WebSocket): void {
    cancelRemove(player);
    const timer = setTimeout(() => {
      pendingRemoves.delete(timer);
      player.disconnectTimer = null;
      if (player.ws === ws) removePlayer(player);
    }, RESUME_GRACE_MS);
    player.disconnectTimer = timer;
    pendingRemoves.add(timer);
  }

  function cancelRemove(player: Player): void {
    if (!player.disconnectTimer) return;
    clearTimeout(player.disconnectTimer);
    pendingRemoves.delete(player.disconnectTimer);
    player.disconnectTimer = null;
  }

  function removePlayer(player: Player): void {
    cancelRemove(player);
    const room = rooms.get(player.roomCode);
    if (!room) return;
    const current = room.players.get(player.id);
    if (!current || current.ws !== player.ws) return;
    room.players.delete(player.id);
    if (room.players.size === 0) rooms.delete(room.code);
  }

  function getOrCreateRoom(code: string): Room {
    const existing = rooms.get(code);
    if (existing) return existing;
    const room: Room = { code, tick: 0, players: new Map() };
    rooms.set(code, room);
    return room;
  }

  function createRoomCode(): string {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let code = "";
      for (let i = 0; i < 4; i += 1) {
        code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return randomUUID().slice(0, 8).toUpperCase();
  }

  function sendWelcome(player: Player, room: Room): void {
    send(player.ws, {
      t: "welcome",
      id: player.id,
      token: player.token,
      room: room.code,
      tick: room.tick,
      ack: player.seq,
      players: snapshotPlayers(room),
    });
  }

  return new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off("error", reject);
      const address = httpServer.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      resolve({
        port,
        close: () => {
          stopped = true;
          for (const pending of pendingRemoves) clearTimeout(pending);
          pendingRemoves.clear();
          return closeServer(timer, wss, httpServer);
        },
      });
    });
  });
}

function snapshotPlayers(room: Room): PlayerState[] {
  const states: PlayerState[] = [];
  for (const player of room.players.values()) {
    states.push({
      id: player.id,
      x: round3(player.x),
      z: round3(player.z),
      yaw: round3(player.yaw),
      color: player.color,
      skill: player.skill,
    });
  }
  return states;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function normalizeRoom(room: string | undefined): string | null {
  if (room === undefined) return null;
  const code = room.trim().toUpperCase();
  if (!ROOM_PATTERN.test(code)) return null;
  return code;
}

function sanitizeResume(resume: string | undefined): string | undefined {
  if (!resume) return undefined;
  if (resume.length > 80 || !/^[\w-]+$/.test(resume)) return undefined;
  return resume;
}

function findByToken(room: Room, token: string): Player | undefined {
  for (const player of room.players.values()) {
    if (player.token === token) return player;
  }
  return undefined;
}

function allocColor(room: Room): number {
  const used = new Set<number>();
  for (const player of room.players.values()) used.add(player.color);
  for (let i = 0; i < MAX_PLAYERS; i += 1) {
    if (!used.has(i)) return i;
  }
  return 0;
}

function parseClientMessage(data: RawData): ClientMessage | null {
  let value: unknown;
  try {
    const text = typeof data === "string" ? data : data.toString();
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const kind = (value as { t?: unknown }).t;
  if (kind === "join") {
    const room = (value as { room?: unknown }).room;
    const resume = (value as { resume?: unknown }).resume;
    if (room !== undefined && typeof room !== "string") return null;
    if (resume !== undefined && typeof resume !== "string") return null;
    return {
      t: "join",
      ...(typeof room === "string" ? { room } : {}),
      ...(typeof resume === "string" ? { resume } : {}),
    };
  }
  if (kind === "input") {
    const seq = (value as { seq?: unknown }).seq;
    const x = (value as { x?: unknown }).x;
    const z = (value as { z?: unknown }).z;
    if (typeof seq !== "number" || typeof x !== "number" || typeof z !== "number") return null;
    return { t: "input", seq, x, z };
  }
  if (kind === "skill") {
    const slot = (value as { slot?: unknown }).slot;
    if (!isSkillSlot(slot)) return null;
    return { t: "skill", slot };
  }
  return null;
}

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function handleHttp(req: IncomingMessage, res: ServerResponse): void {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("ok");
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found");
}

function closeServer(
  timer: ReturnType<typeof setInterval>,
  wss: WebSocketServer,
  httpServer: ReturnType<typeof createServer>,
): Promise<void> {
  clearInterval(timer);
  for (const client of wss.clients) client.terminate();
  return new Promise((resolve, reject) => {
    wss.close((wssError) => {
      httpServer.close((httpError) => {
        if (wssError) reject(wssError);
        else if (httpError) reject(httpError);
        else resolve();
      });
    });
  });
}
