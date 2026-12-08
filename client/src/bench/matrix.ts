import { median, summarize, type BenchRow } from "./metrics.ts";
import { MEASURE_MS, WARMUP_MS, type BenchSpec } from "./spec.ts";

const GAP_MS = 500;

export type RunPhase =
  | { t: "idle" }
  | { t: "warmup"; index: number; until: number }
  | { t: "measure"; index: number; until: number; frames: number[]; pixels: number[] }
  | { t: "done" };

export function startRun(now: number): RunPhase {
  return { t: "warmup", index: 0, until: now + WARMUP_MS };
}

export function stepRun(
  phase: RunPhase,
  now: number,
  frameMs: number,
  pixelHeight: number,
  combos: readonly BenchSpec[],
): { phase: RunPhase; apply: BenchSpec | null; row: BenchRow | null } {
  if (phase.t === "idle" || phase.t === "done") return { phase, apply: null, row: null };
  if (frameMs >= GAP_MS) {
    return {
      phase: { t: "warmup", index: phase.index, until: now + WARMUP_MS },
      apply: combos[phase.index] ?? null,
      row: null,
    };
  }
  if (phase.t === "warmup") {
    if (now < phase.until) return { phase, apply: null, row: null };
    return {
      phase: { t: "measure", index: phase.index, until: now + MEASURE_MS, frames: [], pixels: [] },
      apply: null,
      row: null,
    };
  }
  phase.frames.push(frameMs);
  phase.pixels.push(pixelHeight);
  if (now < phase.until) return { phase, apply: null, row: null };
  const spec = combos[phase.index];
  if (!spec) return { phase: { t: "done" }, apply: null, row: null };
  const row: BenchRow = { ...spec, ...summarize(phase.frames), pixelHeight: median(phase.pixels) };
  const next = phase.index + 1;
  if (next >= combos.length) return { phase: { t: "done" }, apply: null, row };
  return {
    phase: { t: "warmup", index: next, until: now + WARMUP_MS },
    apply: combos[next] ?? null,
    row,
  };
}
