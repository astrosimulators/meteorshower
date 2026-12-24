// SPDX-License-Identifier: AGPL-3.0-only

import { clamp } from '../math.js';

// Apparent V flux is relative to a zero-magnitude source. Keep this
// observer reference independent of the luminous efficiency of ablation.
// The native sky and JS observer are checked together by tools/check.py.
export const visualLimit = 6.5;
export const darkSkyLuminance = 0.00025; // cd/m²
export const darkPointThreshold = 7.054471703020833e-9; // lux at darkSkyLuminance
export const zeroMagnitudeLux = 2.54e-6;

export const magnitudeFlux = magnitude => 10 ** (-0.4 * magnitude);
export const fluxMagnitude = flux => -2.5 * Math.log10(flux);
export const fluxIlluminance = flux => flux * zeroMagnitudeLux;

// Background-limited visual magnitude for both the live population and
// relative site ranking. Luminance is in cd/m².
export function visualMagnitudeLimit(luminance) {
  return clamp(visualLimit - 1.25 * Math.log10(Math.max(1, luminance / darkSkyLuminance)), -6, visualLimit);
}
