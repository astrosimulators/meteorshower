// SPDX-License-Identifier: AGPL-3.0-only
import { maxTrainPoints } from './meteor-environment.js';

// RGBA32F atlas shared by the flight worker, texture uploads and vertex shaders.
// Each field below occupies one texel. Values are texel indices, not byte offsets.
export const rgba = 4;
export const recordsPerRow = maxTrainPoints;
export const instanceFloats = 3; // record index, age, flash contrast or train subdivision/neighbourhood/cache weight

// Eight adjacent flight spans share one conservative visibility deadline.
// This index is for submission only. The GPU still evaluates each live span.
export const wakeBlockSize = 8;
export const trailField = Object.freeze({
  // Span i joins position i to i+1, including across atlas row boundaries.
  position: 0, // position.xyz, deposition time at the far end of the span
  light: 1,   // step (s), brightness, taper, received flux
  colors: 2,  // packed prompt and cooling RGB, wake duration, initial radiance
});
export const trailTexels = Object.keys(trailField).length;

// Two 12-bit square-root times in the 24 exact integer bits of one
// float. Cover slow charge transfer up to the entry height (rise <64 s)
// and faster losses (lifetime ≤0.74 s) without another texture channel.
export const timeBase = 4096;
export const riseScale = 512;
export const lifetimeScale = 4096;

function timeCode(seconds, scale) {
  return Math.min(timeBase - 1, Math.max(1, Math.floor(scale * Math.sqrt(seconds))));
}

export function packOxygenTimes(point) {
  // Round the decay lifetime down so the CPU expiry remains conservative.
  return timeCode(point.greenRise, riseScale) * timeBase + timeCode(1 / point.greenDecayRate, lifetimeScale);
}

// The exposure shoulder limits the sum to 8/3. Store independent square
// roots rounded down so neither branch can outlive its CPU bound.
export const metalRootScale = 2048;
export function packMetalLight({ metalStrength, delayedMetal }) {
  return Math.floor(metalRootScale * Math.sqrt(metalStrength - delayedMetal)) * timeBase
    + Math.floor(metalRootScale * Math.sqrt(delayedMetal));
}

// Two unit fractions and a depletion rate in s⁻¹. q² depletion over the
// second after 0.24 s cannot exceed 2 ln(1.24/0.24) < 4/s. Round loss up.
export const depletionRange = 4;
export function packMetalState({ lowFraction, coolingTime, depletion }) {
  return Math.round(255 * lowFraction) * 65536 + Math.round(255 / (1 + coolingTime)) * 256
    + Math.ceil(255 * Math.sqrt(depletion / depletionRange));
}

// One 24-bit integer keeps the atlas at four texels per knot. Truncate
// diffusion (km²/s) to keep the CPU width bound conservative. Store the
// square root of relative ion yield for resolution at low entry speeds.
export const diffusionScale = 65536 / 0.001; // 16 bits up to 1000 m²/s, exclusive
export function packMixing({ diffusion, ionYield }) {
  return Math.floor(diffusion * diffusionScale) * 256 + Math.round(Math.sqrt(ionYield) * 255);
}

// Pack the background and transient velocity on each axis into one exact
// 24-bit integer. Signed 13+11 bits cover ±256 and ±51.2 m/s respectively.
// Keep the more precise background at the high end for hour-long drift.
export const windBase = 2048;
export const driftBias = 4096;
export const driftScale = 16000;
export const pulseScale = 20000;
export const windError = 0.5 * Math.sqrt(3) * (1 / driftScale + 1 / pulseScale);
export function packWind(velocity, pulse) {
  const background = Math.round((velocity - pulse) * driftScale);
  return (background + driftBias) * windBase + Math.round(pulse * pulseScale) + windBase / 2;
}

// All train passes read the same contiguous row of endpoints. Direct
// submission checks expiry on the CPU. Resident rows use wind.w for expiry.
export const trainField = Object.freeze({
  position: 0, // position.xyz, deposition time
  wind: 1,     // packed drift and pulse per axis, duration (direct) or span expiry (resident)
  emission: 2, // received oxygen, packed oxygen times, received dust, packed exposed metal pair
  mixing: 3,   // vapor (mg/m), diffusivity/ion yield, packed expansion/loss/oxidant, packed metal state
});
export const endpointTexels = Object.keys(trainField).length;
