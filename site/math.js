// SPDX-License-Identifier: AGPL-3.0-only

export const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const mix = (a, b, t) => a + (b - a) * t;

export function smoothstep(low, high, value) {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
}

export const radians = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const direction = (azimuth, altitude) => [
  Math.cos(altitude) * Math.cos(azimuth),
  Math.cos(altitude) * Math.sin(azimuth),
  Math.sin(altitude),
];
