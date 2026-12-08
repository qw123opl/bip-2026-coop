import {
  GRID_SIZE,
  PLAYER_RADIUS,
  SKILL_COOLDOWN,
  TICK_DT,
  blockedAt,
  stepMovement,
  type BossView,
  type CastView,
  type FxEvent,
  type Impact,
  type MinionView,
  type PlayerState,
  type RiftView,
  type Role,
  type ServerMessage,
  type SkillSlot,
  type TileCode,
} from "@bip/shared";
import type { Move } from "./input.ts";

const INTERP_MS = 100;
const RESUME_KEY = "bip-resume-token";
const FLASH_MS = 380;

export type RenderPlayer = {
  id: string;
  x: number;
  z: number;
  yaw: number;
  color: number;
  role: Role;
  skill: 0 | 1 | 2 | 3;
  local: boolean;
};

export type RenderFrame = {
  players: RenderPlayer[];
  tiles: TileCode[];
  boss: BossView | null;
  minions: MinionView[];
  casts: CastView[];
  fx: FxEvent[];
  /** Strongest impact since the previous frame. */
  impact: Impact;
  combos: number;
  rifts: RiftView[];
  pure: number[];
  warn: number[];
  victory: { seconds: number } | null;
  rise: number[];
  heat: number[];
  self: { role: Role; cd: number };
};

export type NetStatus = {
  room: string | null;
  count: number;
  phase: "connecting" | "live" | "closed" | "rejected";
  banner: string | null;
};

type PendingInput = { seq: number; x: number; z: number };

type RemoteSample = {
  t: number;
  x: number;
  z: number;
  yaw: number;
  color: number;
  role: Role;
  skill: 0 | 1 | 2 | 3;
};

export function hasResumeToken(): boolean {
  return readResume() !== null;
}

export function createNet(options: {
  url: string;
  room: string | undefined;
  role: Role;
  onStatus: (status: NetStatus) => void;
}): {
  tick: (dt: number, move: Move) => void;
  sample: (now: number, dt: number) => RenderFrame;
  skill: (slot: SkillSlot, x?: number, z?: number) => void;
  restart: () => void;
  switchRole: (role: Role) => void;
  cooldown: () => number;
  close: () => void;
} {
  const remotes = new Map<string, RemoteSample[]>();
  const pending: PendingInput[] = [];

  let socket: WebSocket | null = null;
  let closedByUs = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let live = false;
  let myId: string | null = null;
  let seq = 0;
  let accumulator = 0;
  let simX = 0;
  let simZ = 0;
  let simYaw = 0;
  let errX = 0;
  let errZ = 0;
  let hasSim = false;
  let myColor = 0;
  let myRole: Role = options.role;
  let myCd = 0;
  const tiles: TileCode[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => 0);
  const rise: number[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => 1);
  const heat: number[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, () => 0);
  let boss: BossView | null = null;
  let minions: MinionView[] = [];
  let casts: CastView[] = [];
  const pendingFx: FxEvent[] = [];
  let pendingImpact: Impact = 0;
  let combos = 0;
  let rifts: RiftView[] = [];
  let pure: number[] = [];
  let warn: number[] = [];
  let victory: { seconds: number } | null = null;
  let serverSkill: 0 | 1 | 2 | 3 = 0;
  let flashSlot: 0 | 1 | 2 | 3 = 0;
  let flashUntil = 0;
  let roomCode = options.room;
  let status: NetStatus = { room: roomCode ?? null, count: 0, phase: "connecting", banner: null };

  connect();

  return { tick, sample, skill, restart, switchRole, cooldown, close };

  function connect(): void {
    if (closedByUs) return;
    setStatus({ phase: "connecting", banner: status.phase === "closed" ? "連線中斷，正在重連…" : null });
    const ws = new WebSocket(options.url);
    socket = ws;
    ws.onopen = () => {
      if (socket !== ws) return;
      const resume = readResume();
      const join = {
        t: "join" as const,
        role: options.role,
        ...(roomCode ? { room: roomCode } : {}),
        ...(resume ? { resume } : {}),
      };
      ws.send(JSON.stringify(join));
    };
    ws.onmessage = (event) => {
      if (socket !== ws) return;
      const message = parseServerMessage(event.data);
      if (!message) return;
      if (message.t === "reject") {
        closedByUs = true;
        const banner = message.reason === "full" ? "房間已滿（最多 4 人）" : "房間碼無效";
        setStatus({ phase: "rejected", banner, count: 0 });
        ws.close();
        return;
      }
      if (message.t === "welcome") {
        myId = message.id;
        writeResume(message.token);
        roomCode = message.room;
        seq = message.ack;
        pending.length = 0;
        hasSim = false;
        errX = 0;
        errZ = 0;
        live = true;
        applyWorld(message);
        applyPlayers(message.players, message.ack, performance.now());
        setStatus({ phase: "live", room: message.room, banner: null, count: message.players.length });
        return;
      }
      applyWorld(message);
      applyPlayers(message.players, message.ack, performance.now());
      setStatus({ count: message.players.length, phase: "live", banner: null });
    };
    ws.onclose = () => {
      if (socket === ws) socket = null;
      live = false;
      if (closedByUs) return;
      setStatus({ phase: "closed", banner: "連線中斷，正在重連…" });
      retry = setTimeout(connect, 400);
    };
    ws.onerror = () => {
      ws.close();
    };
  }

  function tick(dt: number, move: Move): void {
    if (!live || !socket || socket.readyState !== WebSocket.OPEN) return;
    accumulator += dt;
    if (accumulator > 0.2) accumulator = 0.2;
    while (accumulator >= TICK_DT) {
      accumulator -= TICK_DT;
      pushInput(move);
    }
  }

  function pushInput(move: Move): void {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    seq += 1;
    const next = stepMovement(simX, simZ, simYaw, move.x, move.z, TICK_DT, probe);
    simX = next.x;
    simZ = next.z;
    simYaw = next.yaw;
    hasSim = true;
    pending.push({ seq, x: move.x, z: move.z });
    if (pending.length > 90) pending.splice(0, pending.length - 90);
    socket.send(JSON.stringify({ t: "input", seq, x: move.x, z: move.z }));
  }

  function skill(slot: SkillSlot, x?: number, z?: number): void {
    flashSlot = slot;
    flashUntil = performance.now() + FLASH_MS;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (slot === 1 && myCd <= 0) myCd = SKILL_COOLDOWN;
    const aim = x !== undefined && z !== undefined ? { x, z } : {};
    socket.send(JSON.stringify({ t: "skill", slot, ...aim }));
  }

  function restart(): void {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ t: "restart" }));
  }

  function switchRole(role: Role): void {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ t: "role", role }));
  }

  function cooldown(): number {
    return myCd;
  }

  function sample(now: number, dt: number): RenderFrame {
    const decay = Math.exp(-16 * dt);
    errX *= decay;
    errZ *= decay;
    const players: RenderPlayer[] = [];
    if (myId && hasSim) {
      const skillNow = now < flashUntil ? flashSlot : serverSkill;
      players.push({
        id: myId,
        x: simX + errX,
        z: simZ + errZ,
        yaw: simYaw,
        color: myColor,
        role: myRole,
        skill: skillNow,
        local: true,
      });
    }
    for (const [id, history] of remotes) {
      const pose = interpolate(history, now - INTERP_MS);
      if (!pose) continue;
      players.push({
        id,
        x: pose.x,
        z: pose.z,
        yaw: pose.yaw,
        color: pose.color,
        role: pose.role,
        skill: pose.skill,
        local: false,
      });
    }
    const fx = pendingFx.splice(0, pendingFx.length);
    const impact = pendingImpact;
    pendingImpact = 0;
    return {
      players,
      tiles,
      boss,
      minions,
      casts,
      fx,
      impact,
      combos,
      rifts,
      pure,
      warn,
      victory,
      rise,
      heat,
      self: { role: myRole, cd: myCd },
    };
  }

  function applyPlayers(players: PlayerState[], ack: number, now: number): void {
    const present = new Set<string>();
    for (const player of players) {
      present.add(player.id);
      if (player.id === myId) {
        myColor = player.color;
        myRole = player.role;
        myCd = player.cd;
        serverSkill = player.skill;
        reconcile(player, ack);
        continue;
      }
      pushRemote(player, now);
    }
    for (const id of remotes.keys()) {
      if (!present.has(id)) remotes.delete(id);
    }
  }

  function reconcile(server: PlayerState, ack: number): void {
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const input = pending[i];
      if (input && input.seq <= ack) pending.splice(i, 1);
    }
    let x = server.x;
    let z = server.z;
    let yaw = server.yaw;
    for (const input of pending) {
      const next = stepMovement(x, z, yaw, input.x, input.z, TICK_DT, probe);
      x = next.x;
      z = next.z;
      yaw = next.yaw;
    }
    if (!hasSim) {
      simX = x;
      simZ = z;
      simYaw = yaw;
      errX = 0;
      errZ = 0;
      hasSim = true;
      return;
    }
    const visualX = simX + errX;
    const visualZ = simZ + errZ;
    simX = x;
    simZ = z;
    simYaw = yaw;
    errX = visualX - simX;
    errZ = visualZ - simZ;
    if (Math.hypot(errX, errZ) > 3) {
      errX = 0;
      errZ = 0;
    }
  }

  function pushRemote(player: PlayerState, now: number): void {
    let history = remotes.get(player.id);
    if (!history) {
      history = [];
      remotes.set(player.id, history);
    }
    history.push({
      t: now,
      x: player.x,
      z: player.z,
      yaw: player.yaw,
      color: player.color,
      role: player.role,
      skill: player.skill,
    });
    if (history.length > 40) history.splice(0, history.length - 40);
  }

  function probe(x: number, z: number): boolean {
    return blockedAt(tiles, x, z, PLAYER_RADIUS, boss?.alive ? boss : null);
  }

  function applyWorld(message: Extract<ServerMessage, { t: "welcome" | "snapshot" }>): void {
    if (message.tiles.length === tiles.length) {
      for (let i = 0; i < tiles.length; i += 1) {
        tiles[i] = message.tiles[i] ?? 0;
        rise[i] = message.rise[i] ?? 1;
        heat[i] = message.heat[i] ?? 0;
      }
    }
    boss = message.boss;
    minions = message.minions;
    casts = message.casts;
    if (message.fx.length > 0) pendingFx.push(...message.fx);
    if (message.impact > pendingImpact) pendingImpact = message.impact;
    combos = message.combos;
    rifts = message.rifts;
    pure = message.pure;
    warn = message.warn;
    victory = message.victory;
  }

  function close(): void {
    closedByUs = true;
    if (retry) clearTimeout(retry);
    socket?.close();
  }

  function setStatus(patch: Partial<NetStatus>): void {
    const next = { ...status, ...patch };
    if (
      next.room === status.room &&
      next.count === status.count &&
      next.phase === status.phase &&
      next.banner === status.banner
    ) {
      return;
    }
    status = next;
    options.onStatus(status);
  }
}

function interpolate(history: RemoteSample[], target: number): RemoteSample | null {
  const first = history[0];
  if (!first) return null;
  if (history.length === 1 || target <= first.t) return first;
  let previous = first;
  for (let i = 1; i < history.length; i += 1) {
    const next = history[i];
    if (!next) continue;
    if (target <= next.t) {
      const span = next.t - previous.t;
      const amount = span <= 0 ? 1 : (target - previous.t) / span;
      return {
        t: target,
        x: previous.x + (next.x - previous.x) * amount,
        z: previous.z + (next.z - previous.z) * amount,
        yaw: lerpAngle(previous.yaw, next.yaw, amount),
        color: next.color,
        role: next.role,
        skill: next.skill,
      };
    }
    previous = next;
  }
  return previous;
}

function lerpAngle(from: number, to: number, amount: number): number {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + delta * amount;
}

function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object") return null;
    const kind = (value as { t?: unknown }).t;
    if (kind === "welcome" || kind === "snapshot" || kind === "reject") {
      return value as ServerMessage;
    }
  } catch {
    return null;
  }
  return null;
}

function readResume(): string | null {
  try {
    return sessionStorage.getItem(RESUME_KEY);
  } catch {
    return null;
  }
}

function writeResume(token: string): void {
  try {
    sessionStorage.setItem(RESUME_KEY, token);
  } catch {
    // Private mode can block storage. Rejoin still works, as a new player.
  }
}
