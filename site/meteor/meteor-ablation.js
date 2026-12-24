// SPDX-License-Identifier: AGPL-3.0-only
// Fit the peak magnitude on a fixed trajectory and prepare the recorded flight.
// Topocentric positions are north/east/up in kilometres.
import { clamp, dot, radians } from '../math.js';
import { extinctionAt } from '../sky/extinction.js';
import {
  earthRadius, entryAltitude, flightEntrySpeed, flightStep as dt, zeroMagnitudeWatts, trainCeiling, trainFloor,
} from './meteor-environment.js';
import { fluxMagnitude, magnitudeFlux } from '../sky/photometry.js';
import { sampleSpectrum } from './meteor-spectrum.js';
import { sampleMaterial } from './meteor-material.js';
import { prepareFlight } from './meteor-fragments.js';
import { countedMagnitude } from './meteor-sampling.js';

const recordingFlux = magnitudeFlux(8.5);

const length = vector => Math.hypot(...vector);
const unit = vector => {
  const magnitude = length(vector);
  return vector.map(component => component / magnitude);
};
const scale = (vector, factor) => vector.map(component => component * factor);
const add = (a, b) => a.map((component, axis) => component + b[axis]);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];

function pathThrough(point, incoming, elevation) {
  const observerRadius = earthRadius + elevation;
  const fromCentre = add(point, [0, 0, observerRadius]);
  const along = dot(fromCentre, incoming);
  if (along >= 0) return null;
  const discriminant = along ** 2 + (earthRadius + entryAltitude) ** 2 - dot(fromCentre, fromCentre);
  if (discriminant <= 0) return null;
  const halfChord = Math.sqrt(discriminant);
  const start = add(point, scale(incoming, -(along + halfChord)));
  return { start, incoming, observerRadius, airPathLength: 2 * halfChord,
    extinctionSite: extinctionAt(elevation) };
}

function scatteredIncoming(radiant, random) {
  const basis = Math.abs(radiant[2]) < 0.98 ? [0, 0, 1] : [0, 1, 0];
  const east = unit(cross(radiant, basis));
  const north = cross(east, radiant);
  const radius = 0.55 * radians * Math.sqrt(-2 * Math.log(Math.max(1e-6, random())));
  const angle = random() * Math.PI * 2;
  return scale(unit(add(radiant, add(scale(east, radius * Math.cos(angle)),
    scale(north, radius * Math.sin(angle))))), -1);
}

const fitTolerance = 0.004; // absolute log flux ratio

// Peak power is nearly proportional to initial mass over long intervals.
// Interpolate in log space, retaining a bracket across changes of peak.
function fitFlight(integrate, maximumMass, attainablePeak, target) {
  let lo = Math.log(1e-10), hi = Math.log(maximumMass);
  let lowError = -Infinity, highError = Math.log(attainablePeak / target);
  let best = hi, error = highError;
  let previous = hi, previousError = highError;
  let guess = Math.max(lo, hi - highError);
  for (let trial = 0; trial < 14 && error > fitTolerance; trial++) {
    // Once close to the target, capture the full flight on the next
    // trial. A successful fit can then play without repeating the solve.
    const mass = Math.min(maximumMass, Math.exp(guess));
    const record = error < 0.10;
    const flight = integrate(mass, record, target, fitTolerance);
    const delta = Math.log(flight.peak / target);
    if (flight.samples.length) return { initialMass: mass, flight };
    if (Math.abs(delta) < error) {
      best = guess;
      error = Math.abs(delta);
    }
    if (delta < 0) {
      lo = guess;
      lowError = delta;
    } else {
      hi = guess;
      highError = delta;
    }
    // Follow the local log slope even when successive samples land on
    // the same side. Reject extrapolation outside the bracket, and
    // bisect periodically to guarantee progress at changes of peak.
    const secant = guess - delta * (guess - previous) / (delta - previousError);
    const fraction = highError / (highError - lowError);
    previous = guess;
    previousError = delta;
    if (trial % 5 === 4) guess = (lo + hi) / 2;
    else if (secant > lo && secant < hi) guess = secant;
    else guess = hi - (hi - lo) * clamp(fraction, 0.01, 0.99);
  }
  const initialMass = Math.min(maximumMass, Math.exp(best));
  return { initialMass, flight: integrate(initialMass, true) };
}

// Only a terminal failure rejects a job. A successful second trajectory
// or a resampled magnitude still produces one ordinary flight.
function reject(reason, onReject) {
  onReject?.(reason);
  return null;
}

export function simulateMeteor({ stream, radiant, entry, speedCeiling, magnitude: requestedMagnitude, distribution, maximumMass,
  elevation = 0, horizonZ = 0, point, random = Math.random }, onReject) {
  const incoming = scatteredIncoming(radiant, random);
  const physicalEntry = flightEntrySpeed(entry, speedCeiling, random());
  // A random radiant offset can move a grazing trajectory onto the outgoing
  // side of the shell. The mean radiant still supplies an incoming trajectory.
  const path = pathThrough(point, incoming, elevation)
    ?? pathThrough(point, scale(unit(radiant), -1), elevation);
  if (!path) return reject('trajectory', onReject);
  path.horizonZ = horizonZ;
  const material = sampleMaterial(stream, random);
  let requestedFlux = magnitudeFlux(requestedMagnitude);
  const integrate = prepareFlight(path, physicalEntry, material);
  const attainablePeak = integrate(maximumMass, false).peak;
  if (attainablePeak < requestedFlux) {
    if (attainablePeak <= 0) return reject('noPeak', onReject);
    if (!distribution) return reject('massLimit', onReject);
    // Condition the bright tail on what this trajectory can produce.
    const resampled = countedMagnitude(distribution, random, fluxMagnitude(attainablePeak));
    if (resampled === null) return reject('massLimit', onReject);
    requestedFlux = magnitudeFlux(resampled);
  }
  const { initialMass, flight } = fitFlight(integrate, maximumMass, attainablePeak, requestedFlux);
  const { samples, peak, peakIndex, peakPower } = flight;
  // A bright fireball's buildup and decay can both be visible far below peak.
  const first = samples.findIndex(sample => sample.flux >= recordingFlux);
  let last = samples.findLastIndex(sample => sample.flux >= recordingFlux);
  if (first < 0 || last <= first) return reject('tooFewSamples', onReject);
  if (Math.abs(Math.log10(peak / requestedFlux)) > 0.06) return reject('peakFit', onReject);
  // A terminal flare can fall many magnitudes in one step. Include the
  // next weak sample so interpolation reaches darkness before playback ends.
  if (samples[last + 1]) last++;
  const visibleSamples = samples.slice(first, last + 1);
  const peakFlux = samples[peakIndex].flux;
  const apparentMagnitude = fluxMagnitude(peakFlux);
  // Train chemistry can continue along portions clipped from the optical
  // streak. Retain those samples with times relative to the first visible one.
  let trainSamples = [];
  let trainStart = 0;
  // Fast meteors can leave a brief oxygen afterglow even when the head is
  // fairly faint. Retain the high-altitude path for those cases as well.
  const absoluteMagnitude = fluxMagnitude(peakPower / zeroMagnitudeWatts);
  const start = samples.findIndex(sample => Math.min(sample.altitude, sample.depositionAltitude) <= trainCeiling);
  const end = samples.findLastIndex(sample => Math.max(sample.altitude, sample.depositionAltitude) >= trainFloor
    && Math.min(sample.altitude, sample.depositionAltitude) <= trainCeiling);
  if (start >= 0 && end >= start) {
    trainSamples = samples.slice(start, end + 1);
    trainStart = (start - first) * dt;
  }
  return {
    samples: visibleSamples, dt, peak: peakFlux, peakIndex: peakIndex - first, entry: physicalEntry,
    startsAtEntry: first === 0, horizonZ, extinctionSite: path.extinctionSite,
    absoluteMagnitude, photometricMass: flight.photometricMass,
    magnitude: apparentMagnitude, trainSamples, trainStart, observerRadius: path.observerRadius,
    spectrum: sampleSpectrum(stream, material, initialMass, absoluteMagnitude, random),
  };
}
