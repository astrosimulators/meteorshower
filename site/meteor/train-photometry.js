// SPDX-License-Identifier: AGPL-3.0-only
import { radians } from '../math.js';
import { magnitudeFlux, fluxIlluminance } from '../sky/photometry.js';

// Cook & Hawkins (1956), §III estimate magnitude +9 per 3.5 arcmin of
// line for a +6.5 sky. A thin line through a Gaussian aperture contributes
// sqrt(2π) σ radians. Use a nominal 10 arcmin dark-adapted resolution.
export const observerSigma = (10 / 60) * radians / Math.sqrt(8 * Math.LN2);
export const observerExposure = 0.1; // seconds, shared by the visual survey and GPU
const aperture = Math.sqrt(2 * Math.PI) * observerSigma;
export const referenceLux = fluxIlluminance(magnitudeFlux(9)) * aperture / (3.5 / 60 * radians);

// Effective aperture illuminances in lux at 100 km, transverse, before
// extinction. Fit to duration alone with tools/calibrate-afterglows.mjs.
// These are visual equivalents, not measured radiative efficiencies.
export const oxygenScale = 1.38e-8 / referenceLux;
export const metalScale = 9.45e-8 / referenceLux;

// A 1400 K blackbody weighted by CIE V′, expressed in equivalent
// 557.7 nm photopic cd/m². See docs/physics-audit.md for the conversion.
// At 100 km the aperture covers 100 × aperture km along a transverse line.
// The worker applies transmission and actual viewing geometry separately.
const dustLuminance = 1461;
export const dustScale = dustLuminance * (100 * aperture) / (100_000 ** 2 * referenceLux);

// Along a straight path R sin θ equals the impact parameter. The intercepted
// length grows as R / sin θ, cancelling one power of inverse-square loss.
// Near the radiant limit that length smoothly to the available path.
export function lineGeometry(a, b) {
  const [x, y, z] = a;
  const dx = b[0] - x, dy = b[1] - y, dz = b[2] - z;
  return { cross: Math.hypot(y * dz - z * dy, z * dx - x * dz, x * dy - y * dx),
    length: Math.hypot(dx, dy, dz) };
}

export function apertureFactor({ cross, length }, range) {
  if (!length) return 100 / range;
  const unresolved = aperture * range * range;
  return 100 * length / Math.sqrt(cross * cross + unresolved * unresolved);
}
