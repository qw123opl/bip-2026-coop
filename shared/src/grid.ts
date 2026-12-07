export const GRID_SIZE = 16;
export const GRID_ORIGIN = -8;

export function inGrid(i: number, k: number): boolean {
  return i >= 0 && k >= 0 && i < GRID_SIZE && k < GRID_SIZE;
}

export function cellIndexAt(x: number, z: number): number | null {
  const i = Math.floor(x - GRID_ORIGIN);
  const k = Math.floor(z - GRID_ORIGIN);
  if (!inGrid(i, k)) return null;
  return i + k * GRID_SIZE;
}

export function cellCenter(index: number): { x: number; z: number } {
  const i = index % GRID_SIZE;
  const k = Math.floor(index / GRID_SIZE);
  return { x: GRID_ORIGIN + i + 0.5, z: GRID_ORIGIN + k + 0.5 };
}
