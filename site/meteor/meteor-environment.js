// SPDX-License-Identifier: AGPL-3.0-only
// Shared physical units for the collecting field, flight integral and train.
// Heights, ranges and entry speeds are in km and km/s. SI for drag and power.
import { fluxMagnitude } from '../sky/photometry.js';
import { clamp } from '../math.js';
import { extinctionAt, visualTransmission } from '../sky/extinction.js';

export const earthRadius = 6371;
export const entryAltitude = 145;
export const entryEscapeSpeed = Math.sqrt(2 * 398600.435507 / (earthRadius + entryAltitude));
export const maxEntrySpeed = 72;

// Keep the entire ±1.6% speed distribution around the shower speed
// inside the physical envelope, including the upper tail used for sampling.
export function flightEntrySpeed(entry, ceiling = maxEntrySpeed, quantile) {
  return clamp(entry * (0.984 + quantile * 0.032), entryEscapeSpeed, ceiling);
}

// Keep both the high oxygen layer and deeper metal emission. The metal
// taper uses this same lower bound. Grazers may cross it twice.
export const trainFloor = 75;
// The highest observed green emission in very bright fireballs.
export const trainCeiling = 140;
export const zeroMagnitudeWatts = 1500;
// Maximum knots retained per luminous path, including resolved breakups.
export const maxTrainPoints = 64;
export const flightStep = 0.0125;
export const minimumFlightAltitude = 30;

// Representative standard-atmosphere mass density in kg/m³, every 10 km.
export const densities = [
  1.84e-2, 4.00e-3, 1.03e-3, 3.10e-4, 8.28e-5, 1.85e-5, 3.42e-6, 5.60e-7, 9.71e-8,
  2.22e-8, 8.15e-9, 3.83e-9, 2.08e-9,
].map(Math.log);

// Maximum logarithmic density gradient in inverse metres.
export const densityGradient = Math.max(...densities.slice(1).map((value, i) =>
  Math.abs(value - densities[i]) / 10000));

export function densityAt(altitude) {
  const index = clamp((altitude - minimumFlightAltitude) / 10, 0, densities.length - 1.00001);
  const lower = Math.floor(index);
  return Math.exp(densities[lower] + (densities[lower + 1] - densities[lower]) * (index - lower));
}

export const luminousEfficiencyAt = entry => clamp(0.012 * (entry / 40) ** 1.45, 0.002, 0.04);

export function brightestPossibleMagnitude(entry, maximumMass, elevation, speedCeiling) {
  const speed = flightEntrySpeed(entry, speedCeiling, 1);
  // Conservative finite support for the sampler. Even releasing all the
  // kinetic energy within one time step cannot exceed this flux in the model.
  const power = luminousEfficiencyAt(speed) * 0.5 * maximumMass * (speed * 1000) ** 2 / flightStep;
  const nearestRange = minimumFlightAltitude - elevation;
  return fluxMagnitude(power / zeroMagnitudeWatts * (100 / nearestRange) ** 2
    * visualTransmission(1, extinctionAt(elevation)));
}
