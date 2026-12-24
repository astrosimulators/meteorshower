// SPDX-License-Identifier: AGPL-3.0-only
import { MeteorVisibility } from './meteor-visibility.js';

// Both the rate readout and the overlay use the current engine projection,
// even on quiet frames when there is no meteor to draw. Keep copies of the
// tables outside Wasm so a growing heap cannot invalidate them mid-draw.
export function createMeteorCamera(engine) {
  const visibility = new MeteorVisibility();
  const camera = { rotation: new Float32Array(9), visibility };
  const headerBytes = 17 * Float64Array.BYTES_PER_ELEMENT;
  const pointer = engine._malloc(headerBytes + Math.max(
    visibility.sky.byteLength, visibility.moon.byteLength, visibility.curve.byteLength, visibility.contrast.byteLength));
  if (!pointer) throw Error('Cannot allocate meteor camera');
  const index = pointer / Float64Array.BYTES_PER_ELEMENT;
  const blocked = (azimuth, up) => engine._prototype_field_blocked(azimuth, up);
  return {
    read() {
      if (!engine._prototype_meteor_camera(pointer)) throw Error('Expected stereographic sky projection');
      const heap = engine.HEAPF64;
      for (let i = 0; i < 9; i++) camera.rotation[i] = heap[index + i];
      camera.x = heap[index + 9];
      camera.y = heap[index + 10];
      camera.refraction = heap[index + 11];
      visibility.refraction = camera.refraction;
      camera.flashContrast = heap[index + 15];
      camera.blocked = heap[index + 16] ? blocked : null;
      visibility.horizonZ = heap[index + 14];
      visibility.update(engine, pointer + headerBytes, heap[index + 12], heap[index + 13]);
      return camera;
    },
    dispose() { engine._free(pointer); },
  };
}
