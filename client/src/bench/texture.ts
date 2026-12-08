import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";
import type { TexTier } from "./spec.ts";

const cache = new Map<TexTier, CanvasTexture>();

export function detailTexture(size: TexTier): CanvasTexture {
  const hit = cache.get(size);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  paintDetail(ctx, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.needsUpdate = true;
  cache.set(size, texture);
  return texture;
}

function paintDetail(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = "#c6865a";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = size === 512 ? "#8c4a2f" : "#1f6f68";
  ctx.fillRect(0, Math.floor(size * 0.28), size, Math.floor(size * 0.36));
  ctx.fillStyle = "#f4efe6";
  ctx.fillRect(Math.floor(size * 0.08), Math.floor(size * 0.34), Math.floor(size * 0.18), Math.floor(size * 0.14));
  ctx.fillStyle = "#1a140c";
  ctx.fillRect(Math.floor(size * 0.72), Math.floor(size * 0.34), Math.floor(size * 0.18), Math.floor(size * 0.14));
  ctx.fillStyle = "#241c18";
  ctx.fillRect(0, Math.floor(size * 0.62), size, Math.max(4, Math.floor(size * 0.07)));
  if (size === 512) {
    for (let x = 0; x < size; x += 64) {
      ctx.fillStyle = "rgba(243, 230, 208, 0.8)";
      ctx.fillRect(x, 0, 14, size);
    }
  } else {
    ctx.strokeStyle = "rgba(243, 230, 208, 0.85)";
    ctx.lineWidth = Math.max(2, size / 180);
    for (let i = -size; i < size * 2; i += 28) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }
  }
  const cell = 4;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const n = hash(x, y);
      if (n <= 0.82) continue;
      ctx.fillStyle = n > 0.94 ? "rgba(255,236,210,0.55)" : "rgba(20,12,8,0.4)";
      ctx.fillRect(x, y, 2, 2);
    }
  }
}

function hash(x: number, y: number): number {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
