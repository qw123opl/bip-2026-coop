export const TRI_TIERS = [4000, 8000, 15000] as const;
export const TEX_TIERS = [512, 1024] as const;
export const MATERIALS = ["lambert", "standard"] as const;

export type TriTier = (typeof TRI_TIERS)[number];
export type TexTier = (typeof TEX_TIERS)[number];
export type MatKind = (typeof MATERIALS)[number];
export type CamId = "portrait" | "landscape" | "closeB" | "closeC" | "closeD";

export type CamPreset = {
  id: CamId;
  label: string;
  fov: number;
  distance: number;
};

export const PITCH_DEG = 50;

export const CAMERAS = [
  { id: "portrait", label: "現行直向", fov: 52, distance: 14.8 },
  { id: "landscape", label: "現行橫向", fov: 38, distance: 11.5 },
  { id: "closeB", label: "拉近橫向 B", fov: 34, distance: 9.5 },
  { id: "closeC", label: "拉近橫向 C", fov: 30, distance: 8.5 },
  { id: "closeD", label: "拉近直向 D", fov: 45, distance: 11 },
] as const satisfies readonly CamPreset[];

export type BenchSpec = {
  playerTris: TriTier;
  texture: TexTier;
  material: MatKind;
  camera: CamId;
};

export function cameraPreset(id: CamId): CamPreset {
  const preset = CAMERAS.find((item) => item.id === id);
  if (!preset) throw new Error(`unknown camera ${id}`);
  return preset;
}

export function matrixCombos(): BenchSpec[] {
  const combos: BenchSpec[] = [];
  for (const playerTris of TRI_TIERS) {
    for (const texture of TEX_TIERS) {
      for (const material of MATERIALS) {
        for (const camera of CAMERAS) {
          combos.push({ playerTris, texture, material, camera: camera.id });
        }
      }
    }
  }
  return combos;
}

export const MINION_TRIS: TriTier = 4000;
export const BOSS_TRIS: TriTier = 8000;
export const WARMUP_MS = 2000;
export const MEASURE_MS = 5000;
