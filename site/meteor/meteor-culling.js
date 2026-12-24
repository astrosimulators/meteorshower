// SPDX-License-Identifier: AGPL-3.0-only
import { trainEmission, wingExtension } from './train-emission.js';
import { flightStride } from './meteor-batch.js';

// Match the quartic support in train-shaders, including recentering.
const columnSupport = Math.sqrt(7) * (1 + wingExtension);

export function trainOutsideView(effect, age, camera, width, height, pixel) {
  const oldest = age - effect.oldest;
  const elapsed = age - effect.midpoint;
  const x = effect.x + effect.vx * elapsed;
  const y = effect.y + effect.vy * elapsed;
  const z = effect.z + effect.vz * elapsed;
  const distance = Math.sqrt(x * x + y * y + z * z);
  // Wind and interpolation keep all live span endpoints inside this sphere.
  const radius = effect.radius + effect.windRadius * oldest;
  if (distance <= radius) return false;
  const spread = camera.maxPixelsPerRadian * Math.sqrt(effect.spread ** 2 + 2 * effect.diffusion * oldest)
    / (distance - radius);
  // Cover any diffuse plume or split filament, including subpixel coverage.
  const { splitSpeed, splitStart, splitTime } = trainEmission;
  const rim = 0.5 * splitSpeed * Math.min(splitTime, Math.max(0, oldest - splitStart));
  // Hermite transverse offsets stay within one quarter of the chord.
  const bend = 0.25 * (effect.chord + oldest * effect.shear);
  const pad = columnSupport * spread + (rim + bend) * camera.maxPixelsPerRadian / (distance - radius) + 2 + pixel;
  return outsideEdges(camera, width, height, x, y, z, radius, pad, distance) !== 0;
}

// Each bit is one stereographic viewport edge. For example, the signed
// right-edge test is view.x + k * view.z > k * length(position).
// Inflate the bounds for source width, refraction and float rounding.
function outsideEdges(camera, width, height, x, y, z, radius, pad, distance) {
  const r = camera.rotation;
  const sideX = r[0] * x + r[3] * y + r[6] * z;
  const sideY = r[1] * x + r[4] * y + r[7] * z;
  const depth = r[2] * x + r[5] * y + r[8] * z;
  const kx = (0.5 + pad / width) / Math.abs(camera.x);
  const ky = (0.5 + pad / height) / Math.abs(camera.y);
  const variation = radius + (distance + radius) * camera.angularMargin;
  const bx = kx * (distance - depth) + variation * (Math.sqrt(1 + kx * kx) + kx);
  const by = ky * (distance - depth) + variation * (Math.sqrt(1 + ky * ky) + ky);
  return (sideX > bx ? 1 : sideX < -bx ? 2 : 0) | (sideY > by ? 4 : sideY < -by ? 8 : 0);
}

function sampleEdges(samples, index, camera, width, height, pad) {
  const i = index * flightStride;
  const x = samples[i], y = samples[i + 1], z = samples[i + 2];
  return outsideEdges(camera, width, height, x, y, z, 0, pad, Math.sqrt(x * x + y * y + z * z));
}

// The live wake and the partial span up to the head follow a straight
// chord. For a given edge the excluded half-cone is convex, so we can
// reject a whole range only when both endpoints share an outside edge.
export function chordOutsideView(samples, start, end, camera, width, height, pad) {
  const first = sampleEdges(samples, start, camera, width, height, pad);
  return first !== 0 && (first & sampleEdges(samples, end, camera, width, height, pad)) !== 0;
}
