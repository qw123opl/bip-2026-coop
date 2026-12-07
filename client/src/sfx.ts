// Procedural WebAudio, no external sample, written for this game.

export type Sfx = {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  cast: () => void;
  hit: () => void;
  heavyHit: () => void;
  telegraph: () => void;
  combo: () => void;
};

export function createSfx(): Sfx {
  let ctx: AudioContext | null = null;
  let out: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let muted = false;

  return {
    unlock() {
      if (!ctx) {
        if (typeof AudioContext === "undefined") return;
        ctx = new AudioContext();
        out = ctx.createGain();
        out.gain.value = 0.6;
        out.connect(ctx.destination);
        noise = whiteNoise(ctx, 0.4);
      }
      if (ctx.state === "suspended") void ctx.resume();
    },
    setMuted(next) {
      muted = next;
    },
    cast() {
      tone("triangle", 320, 720, 0.13, 0.16);
      hiss(0.09, 0.12, "highpass", 2400);
    },
    hit() {
      hiss(0.07, 0.32, "lowpass", 1800);
      tone("square", 190, 90, 0.06, 0.07);
    },
    heavyHit() {
      hiss(0.2, 0.45, "lowpass", 900);
      tone("sine", 120, 42, 0.24, 0.5);
    },
    telegraph() {
      tone("square", 1350, 1250, 0.035, 0.05);
    },
    combo() {
      tone("triangle", 520, 880, 0.12, 0.2);
      tone("sine", 880, 1320, 0.18, 0.16);
    },
  };

  function ready(): { ctx: AudioContext; out: GainNode } | null {
    if (muted || !ctx || !out || ctx.state !== "running") return null;
    return { ctx, out };
  }

  function tone(type: OscillatorType, from: number, to: number, seconds: number, peak: number): void {
    const live = ready();
    if (!live) return;
    const t = live.ctx.currentTime;
    const osc = live.ctx.createOscillator();
    const gain = live.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
    envelope(gain, t, seconds, peak);
    osc.connect(gain).connect(live.out);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }

  function hiss(seconds: number, peak: number, shape: BiquadFilterType, cutoff: number): void {
    const live = ready();
    if (!live || !noise) return;
    const t = live.ctx.currentTime;
    const source = live.ctx.createBufferSource();
    const filter = live.ctx.createBiquadFilter();
    const gain = live.ctx.createGain();
    source.buffer = noise;
    filter.type = shape;
    filter.frequency.value = cutoff;
    envelope(gain, t, seconds, peak);
    source.connect(filter).connect(gain).connect(live.out);
    source.start(t);
    source.stop(t + seconds + 0.02);
  }
}

function envelope(gain: GainNode, t: number, seconds: number, peak: number): void {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
}

function whiteNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}
