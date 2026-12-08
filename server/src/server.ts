import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import {
  MAX_PLAYERS,
  SKILL_FLASH_TICKS,
  TICK_RATE,
  PLAYER_SPAWNS,
  addActor,
  createMatch,
  chargeMark,
  encodeGlance,
  encodeTiles,
  emptyCooldowns,
  isSkillSlot,
  pureCells,
  removeActor,
  restartMatch,
  riftClockFromEnv,
  riftViews,
  setActorRole,
  simulateTick,
  warnCells,
  type AimPoint,
  type BossView,
  type CastView,
  type ClientMessage,
  type FxEvent,
  type Impact,
  type PlayerState,
  type MinionView,
  type Role,
  type ServerMessage,
  type SimState,
  type SkillSlot,
  type Telegraph,
  type TickCommand,
  type WindupView,
} from "@bip/shared";

const ROOM_PATTERN = /^[A-Za-z0-9]{2,8}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_INPUTS_PER_SEC = 60;
export const RESUME_GRACE_MS = 5_000;

const SPAWNS = PLAYER_SPAWNS;

type Command = { seq: number; x: number; z: number };

type Player = {
  id: string;
  /** Unguessable reconnect secret. Not included in shared snapshots. */
  token: string;
  ws: WebSocket;
  roomCode: string;
  color: number;
  /** Highest command seq already simulated. Sent back as ack. */
  seq: number;
  /** Highest command seq accepted into the queue (may still be unsimulated). */
  accepted: number;
  queue: Command[];
  pending: 0 | SkillSlot;
  /** Ground point sent with the pending skill. Null casts along facing. */
  pendingAim: AimPoint | null;
  skill: 0 | SkillSlot;
  skillUntil: number;
  inputsInWindow: number;
  windowStarted: number;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
};

type Room = {
  code: string;
  sim: SimState;
  fx: FxEvent[];
  impact: Impact;
  players: Map<string, Player>;
};

export type RunningServer = {
  port: number;
  close: () => Promise<void>;
};

export function startGameServer(options: { host: string; port: number }): Promise<RunningServer> {
  const rooms = new Map<string, Room>();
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
      else if (msg.t === "role") applyRole(player, msg);
      else if (msg.t === "restart") applyRestart(player);
    });

    ws.on("close", () => {
      if (stopped || !player || player.ws !== ws) return;
      scheduleRemove(player);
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
        existing.pending = 0;
        existing.pendingAim = null;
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
      color: allocColor(room),
      seq: 0,
      accepted: 0,
      queue: [],
      pending: 0,
      pendingAim: null,
      skill: 0,
      skillUntil: 0,
      inputsInWindow: 0,
      windowStarted: Date.now(),
      disconnectTimer: null,
    };
    room.players.set(created.id, created);
    room.sim = addActor(room.sim, {
      id: created.id,
      x: spawn.x,
      z: spawn.z,
      yaw: Math.atan2(-spawn.x, -spawn.z),
      role: msg.role ?? "shatter",
      cd: emptyCooldowns(),
    });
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
    player.skillUntil = room.sim.tick + SKILL_FLASH_TICKS;
    player.pending = msg.slot;
    player.pendingAim = msg.x !== undefined && msg.z !== undefined ? { x: msg.x, z: msg.z } : null;
  }

  function applyRestart(player: Player): void {
    const room = rooms.get(player.roomCode);
    if (!room) return;
    room.sim = restartMatch(room.sim);
    let index = 0;
    for (const seated of room.players.values()) {
      const spawn = SPAWNS[index] ?? SPAWNS[0];
      const actor = room.sim.actors.find((item) => item.id === seated.id);
      if (actor && spawn) {
        actor.x = spawn.x;
        actor.z = spawn.z;
        actor.yaw = Math.atan2(-spawn.x, -spawn.z);
      }
      seated.skill = 0;
      seated.pending = 0;
      seated.pendingAim = null;
      index += 1;
    }
    room.fx = [];
    room.impact = 0;
  }

  function applyRole(player: Player, msg: Extract<ClientMessage, { t: "role" }>): void {
    if (!allowInput(player)) return;
    const room = rooms.get(player.roomCode);
    if (!room) return;
    room.sim = setActorRole(room.sim, player.id, msg.role);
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
      if (room.players.size === 0) continue;
      const commands: TickCommand[] = [];
      for (const player of room.players.values()) {
        const command = player.queue[player.queue.length - 1];
        player.queue.length = 0;
        commands.push({
          id: player.id,
          moveX: command?.x ?? 0,
          moveZ: command?.z ?? 0,
          cast: player.pending === 1,
          aim: player.pending === 1 ? player.pendingAim : null,
        });
        player.pending = 0;
        player.pendingAim = null;
        if (command) player.seq = command.seq;
      }
      const result = simulateTick(room.sim, commands);
      room.sim = result.state;
      room.fx = result.fx;
      room.impact = result.impact;
      for (const player of room.players.values()) {
        if (player.skill !== 0 && room.sim.tick >= player.skillUntil) player.skill = 0;
      }
      const states = snapshotPlayers(room);
      const world = worldFields(room);
      for (const player of room.players.values()) {
        const message: ServerMessage = {
          t: "snapshot",
          tick: room.sim.tick,
          ack: player.seq,
          players: states,
          ...world,
        };
        send(player.ws, message);
      }
    }
  }

  function scheduleRemove(player: Player): void {
    cancelRemove(player);
    player.disconnectTimer = setTimeout(() => {
      player.disconnectTimer = null;
      removePlayer(player);
    }, RESUME_GRACE_MS);
  }

  function cancelRemove(player: Player): void {
    if (!player.disconnectTimer) return;
    clearTimeout(player.disconnectTimer);
    player.disconnectTimer = null;
  }

  function removePlayer(player: Player): void {
    const room = rooms.get(player.roomCode);
    if (!room) return;
    const current = room.players.get(player.id);
    if (!current || current.ws !== player.ws) return;
    room.players.delete(player.id);
    room.sim = removeActor(room.sim, player.id);
    if (room.players.size === 0) rooms.delete(room.code);
  }

  function getOrCreateRoom(code: string): Room {
    const existing = rooms.get(code);
    if (existing) return existing;
    const clock = riftClockFromEnv(process.env);
    const proof = process.env.BIP_BEAST_PROOF === "1";
    const crowd = process.env.BIP_CROWD === "1";
    const room: Room = {
      code,
      sim: createMatch({
        ...(clock ? { clock } : {}),
        ...(proof ? { proof: true } : {}),
        ...(crowd && !proof ? { crowd: true, layout: [] } : {}),
      }),
      fx: [],
      impact: 0,
      players: new Map(),
    };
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
      tick: room.sim.tick,
      ack: player.seq,
      players: snapshotPlayers(room),
      ...worldFields(room),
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
          for (const room of rooms.values()) {
            for (const player of room.players.values()) cancelRemove(player);
          }
          return closeServer(timer, wss, httpServer);
        },
      });
    });
  });
}

function snapshotPlayers(room: Room): PlayerState[] {
  const states: PlayerState[] = [];
  for (const player of room.players.values()) {
    const actor = room.sim.actors.find((item) => item.id === player.id);
    if (!actor) continue;
    states.push({
      id: player.id,
      x: round3(actor.x),
      z: round3(actor.z),
      yaw: round3(actor.yaw),
      color: player.color,
      skill: player.skill,
      role: actor.role,
      cd: actor.cd[actor.role],
      hp: round3(actor.hp),
      maxHp: round3(actor.maxHp),
    });
  }
  return states;
}

function worldFields(room: Room): {
  tiles: ReturnType<typeof encodeTiles>;
  rise: number[];
  heat: number[];
  boss: BossView;
  minions: MinionView[];
  casts: CastView[];
  fx: FxEvent[];
  impact: Impact;
  shake: boolean;
  combos: number;
  rifts: ReturnType<typeof riftViews>;
  pure: number[];
  warn: number[];
  victory: { seconds: number } | null;
} {
  const boss = room.sim.boss;
  const tick = room.sim.tick;
  return {
    tiles: encodeTiles(room.sim.cells, tick),
    ...encodeGlance(room.sim.cells, tick),
    minions: room.sim.minions
      .filter((minion) => minion.alive)
      .map((minion) => ({
        id: minion.id,
        x: round3(minion.x),
        z: round3(minion.z),
        yaw: round3(minion.yaw),
        flash: minion.flashUntil >= tick,
        ash: minion.ashUntil > 0,
        windup: windupView(minion.telegraph),
        kind: minion.kind,
        pose: minionPose(minion, tick),
        line: chargeLine(minion, tick),
      })),
    boss: {
      x: round3(boss.x),
      z: round3(boss.z),
      yaw: round3(boss.yaw),
      hp: boss.hp,
      maxHp: boss.maxHp,
      alive: boss.alive,
      flash: boss.flashUntil >= tick,
      windup: windupView(boss.telegraph),
    },
    casts: room.sim.casts.map((cast) => ({
      id: cast.actorId,
      role: cast.role,
      x: round3(cast.aimX),
      z: round3(cast.aimZ),
      cells: cast.cells,
    })),
    fx: room.fx,
    impact: room.impact,
    shake: room.impact > 0,
    combos: room.sim.combos,
    rifts: riftViews(room.sim),
    pure: pureCells(room.sim),
    warn: warnCells(room.sim),
    victory: room.sim.victory ? { seconds: room.sim.victory.seconds } : null,
  };
}

function minionPose(minion: SimState["minions"][number], tick: number): MinionView["pose"] {
  if (minion.stunUntil > tick) return "stun";
  if (minion.kind === "rhino" && minion.act.t === "windup") return "windup";
  if (minion.kind === "rhino" && minion.act.t === "charge") return "charge";
  return "walk";
}

function chargeLine(minion: SimState["minions"][number], tick: number): MinionView["line"] {
  const mark = chargeMark(minion, tick);
  if (!mark) return null;
  return {
    x: round3(mark.x),
    z: round3(mark.z),
    yaw: round3(mark.yaw),
    len: round3(mark.len),
    fill: round3(mark.fill),
  };
}

function windupView(mark: Telegraph | null): WindupView | null {
  if (!mark) return null;
  return { x: round3(mark.x), z: round3(mark.z), r: mark.radius, phase: mark.struck ? "strike" : "windup" };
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
    const role = (value as { role?: unknown }).role;
    if (room !== undefined && typeof room !== "string") return null;
    if (resume !== undefined && typeof resume !== "string") return null;
    if (role !== undefined && typeof role !== "string") return null;
    const parsedRole = typeof role === "string" ? parseRole(role) : undefined;
    return {
      t: "join",
      ...(typeof room === "string" ? { room } : {}),
      ...(typeof resume === "string" ? { resume } : {}),
      ...(parsedRole ? { role: parsedRole } : {}),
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
    const x = (value as { x?: unknown }).x;
    const z = (value as { z?: unknown }).z;
    if (!isSkillSlot(slot)) return null;
    if (x !== undefined && !isFiniteNumber(x)) return null;
    if (z !== undefined && !isFiniteNumber(z)) return null;
    return { t: "skill", slot, ...(isFiniteNumber(x) && isFiniteNumber(z) ? { x, z } : {}) };
  }
  if (kind === "restart") return { t: "restart" };
  if (kind === "role") {
    const role = (value as { role?: unknown }).role;
    if (typeof role !== "string") return null;
    const parsed = parseRole(role);
    if (!parsed) return null;
    return { t: "role", role: parsed };
  }
  return null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseRole(value: string): Role | undefined {
  if (value === "shatter" || value === "ember" || value === "builder") return value;
  return undefined;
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
