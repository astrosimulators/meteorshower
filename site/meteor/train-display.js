// SPDX-License-Identifier: AGPL-3.0-only
import { metalScale, oxygenScale } from './train-photometry.js';

export const trainCoreWidth = 0.66; // Minimum optical width in CSS pixels.

// Screen transfer and numerical support. Neither cutoff is an
// observer threshold. The GPU and conservative CPU bounds share them.
export const trainDisplay = Object.freeze({
  cutoff: 0.002,
  fullAlpha: 0.004,
  // Linear Y at reference exposure. Keep the short line on the same
  // screen contrast scale across spectra (tools/survey-afterglow-display.mjs).
  lineLuminance: 0.84,
  columnLuminance: 0.65,
});

// Display amplitudes at deposition. Keep faint sources linear and
// compress bright ones before decay so local minima survive the fade.
// Both metal components share a gain to preserve their physical ratio.
export const lineTransfer = Object.freeze({
  knee: 0.90, compression: 3.5, ceiling: 2, oxygen: 1.74, dust: 0.18,
  metal: 0.80, metalShoulder: 0.30,
});

function lineExposure(strength) {
  const x = strength / oxygenScale;
  const { knee, compression, ceiling } = lineTransfer;
  return Math.min(ceiling, Math.log1p(knee * x / Math.sqrt(1 + x)) / compression);
}

export function metalExposure(point) {
  const metalGain = lineTransfer.metal / (metalScale + lineTransfer.metalShoulder * point.metalStrength);
  return {
    metalStrength: metalGain * point.metalStrength,
    delayedMetal: metalGain * point.delayedMetal,
  };
}

export function promptExposure(point) {
  const light = metalExposure(point);
  light.greenStrength = lineTransfer.oxygen * lineExposure(point.greenStrength);
  light.redStrength = lineTransfer.dust * lineExposure(point.redStrength);
  return light;
}
