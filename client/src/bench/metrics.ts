import type { BenchSpec } from "./spec.ts";

export type FrameStats = {
  avgFps: number;
  low1: number;
  avgFrameMs: number;
};

export type BenchRow = BenchSpec &
  FrameStats & {
    pixelHeight: number;
  };

export function summarize(frameMs: readonly number[]): FrameStats {
  if (frameMs.length === 0) return { avgFps: 0, low1: 0, avgFrameMs: 0 };
  let sum = 0;
  for (const ms of frameMs) sum += ms;
  const avgFrameMs = sum / frameMs.length;
  const worst = [...frameMs].sort((a, b) => b - a);
  const count = Math.max(1, Math.ceil(worst.length * 0.01));
  let worstSum = 0;
  for (let i = 0; i < count; i += 1) worstSum += worst[i] ?? 0;
  return {
    avgFps: 1000 / avgFrameMs,
    low1: 1000 / (worstSum / count),
    avgFrameMs,
  };
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function formatNum(value: number, digits: number): string {
  return value.toFixed(digits);
}

export function toMarkdown(rows: readonly BenchRow[]): string {
  const header = "| 面數 | 貼圖 | 材質 | 鏡頭 | 平均 FPS | 1% low | 平均幀時間 | 角色像素高度 |";
  const rule = "| --- | --- | --- | --- | --- | --- | --- | --- |";
  const lines = rows.map(
    (row) =>
      `| ${row.playerTris} | ${row.texture} | ${row.material} | ${row.camera} | ${formatNum(row.avgFps, 1)} | ${formatNum(row.low1, 1)} | ${formatNum(row.avgFrameMs, 2)} | ${formatNum(row.pixelHeight, 0)} |`,
  );
  return [header, rule, ...lines].join("\n");
}

export function chromeGap(innerHeight: number, visualHeight: number, screenHeight: number): {
  innerMinusVisual: number;
  screenMinusVisual: number;
} {
  return {
    innerMinusVisual: innerHeight - visualHeight,
    screenMinusVisual: screenHeight - visualHeight,
  };
}
