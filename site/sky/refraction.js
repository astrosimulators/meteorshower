// SPDX-License-Identifier: AGPL-3.0-only
// Match engine/src/algos/refraction.c. The pressure/temperature factor is in
// degrees. Remove the small zenith residual of Sæmundsson's approximation.
import { clamp, radians } from '../math.js';

const zenithResidual = Math.tan(10.3 / 95.11 * radians);

export function refractionAngle(altitude, factor) {
  const a = Math.max(-3.54, altitude);
  const bend = 1 / Math.tan((a + 10.3 / (a + 5.11)) * radians) + zenithResidual;
  return factor * radians * bend * clamp((altitude + 5) / 1.46);
}

// The CPU projection uses a ray of arbitrary length. Keep its horizontal
// radius and adjust the height so the *angle* changes by the full bend.
export function apparentHeight(radius, height, factor) {
  if (factor <= 0 || !radius) return height;
  const altitude = Math.atan2(height, radius);
  return radius * Math.tan(altitude + refractionAngle(altitude / radians, factor));
}

// The GPU instead rotates a unit ray in its vertical plane. Both projections
// use true altitude for extinction, apparent altitude only for positioning.
export const refractionShader = `
vec3 refractSky(vec3 dir, float factor) {
  if (factor <= 0.0 || dir.z <= -0.087156) return dir;
  float rho = length(dir.xy);
  if (rho < 1e-6) return dir;
  float h = degrees(atan(dir.z, rho));
  float a = max(h, -3.54);
  float bend = 1.0 / tan(radians(a + 10.3 / (a + 5.11))) + ${zenithResidual};
  float shift = radians(factor * bend * clamp((h + 5.0) / 1.46, 0.0, 1.0));
  float c = cos(shift), s = sin(shift);
  return vec3(dir.xy * (c - dir.z * s / rho), dir.z * c + rho * s);
}`;
