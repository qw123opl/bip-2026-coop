import { PerspectiveCamera } from "three";
import { PITCH_DEG, cameraPreset, type CamId } from "./spec.ts";

const PITCH = (PITCH_DEG * Math.PI) / 180;

export function placeCamera(camera: PerspectiveCamera, id: CamId, aspect: number): void {
  const preset = cameraPreset(id);
  camera.fov = preset.fov;
  camera.aspect = aspect;
  camera.near = 0.1;
  camera.far = 200;
  camera.updateProjectionMatrix();
  camera.position.set(0, Math.sin(PITCH) * preset.distance, Math.cos(PITCH) * preset.distance);
  camera.lookAt(0, 0.7, 0);
}
