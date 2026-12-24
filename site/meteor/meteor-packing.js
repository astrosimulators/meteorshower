// SPDX-License-Identifier: AGPL-3.0-only
import { zeroMagnitudeWatts } from './meteor-environment.js';
import { spectraAt } from './spectral-transport.js';
import { flightStride } from './meteor-batch.js';
import { meteorColor } from './meteor-spectrum.js';
import {
  displayMeteorFlux, flightEnvelope, packColor, trailStyle, wakeDeadline, wakeDuration, wakeStrength,
} from './meteor-light.js';
import {
  packWind, windError, packMixing, packMetalLight, packMetalState, packOxygenTimes, rgba, recordsPerRow, trailField, trailTexels,
  trainField, endpointTexels, wakeBlockSize,
} from './meteor-gpu-layout.js';
import { columnYield, trainEmission } from './train-emission.js';
import { metalExposure } from './train-display.js';

const trailStride = rgba * trailTexels;
const endpointStride = rgba * endpointTexels;

function writeVector(buffer, at, vector) {
  buffer[at] = vector[0];
  buffer[at + 1] = vector[1];
  buffer[at + 2] = vector[2];
}

function squaredDistance(a, b) {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  return x * x + y * y + z * z;
}

export const wakeLength = count => Math.ceil(count / recordsPerRow) * recordsPerRow * trailStride;
export const trainLength = count => count * endpointStride;

// Compute the received spectrum once in the worker. The point, fractional
// endcap and completed span read exactly the same tint and boundary fade.
export function packFlight(meteor, heads = new Float64Array(meteor.samples.length * flightStride),
  wake = new Float32Array(wakeLength(meteor.samples.length))) {
  const { dt, spectrum, samples } = meteor;
  const table = spectraAt(meteor.extinctionSite).head;
  const last = samples.length - 1;
  const duration = wakeDuration(meteor);
  const envelope = flightEnvelope(meteor);
  const wakeEnds = new Float32Array(Math.ceil(last / wakeBlockSize));
  let brightest = 0, block = 0, endFlux = 0;
  const emission = [0, 0, 0], rgb = [0, 0, 0], cooling = [0, 0, 0];
  for (let i = 0; i <= last; i++) {
    const sample = samples[i];
    const at = i * flightStride;
    const startFlux = endFlux;
    endFlux = displayMeteorFlux(envelope, sample.flux, i * dt);
    const [x, y, z] = sample.position;
    const range2 = x*x + y*y + z*z;
    const height = z / Math.sqrt(range2);
    meteorColor(sample, spectrum, rgb, cooling, table, height, dt, emission);
    writeVector(heads, at, sample.position);
    heads[at + 3] = sample.flux;
    heads[at + 4] = packColor(rgb[0], rgb[1], rgb[2]);
    // Flux at the observer in vacuum. Normalize by V here, before any
    // extinction, color encoding, presentation fade or frame averaging.
    const yV = .2126 * emission[0] + .7152 * emission[1] + .0722 * emission[2];
    const scale = sample.power / zeroMagnitudeWatts * 10000 / (range2 * yV);
    for (let c = 0; c < 3; c++) heads[at + 5 + c] = emission[c] * scale;
    writeVector(wake, i * trailStride + trailField.position * rgba, sample.position);
    if (!i) continue;
    const style = trailStyle(startFlux, endFlux, i - 0.5, last);
    const offset = (i - 1) * trailStride;
    const start = offset + trailField.position * rgba;
    const light = offset + trailField.light * rgba;
    const colors = offset + trailField.colors * rgba;
    wake[start + 3] = i * dt;
    wake[light] = dt;
    wake[light + 1] = style.brightness;
    wake[light + 2] = style.taper;
    wake[light + 3] = style.receivedFlux;
    wake[colors] = heads[at + 4];
    wake[colors + 1] = packColor(cooling[0], cooling[1], cooling[2]);
    wake[colors + 2] = duration;
    wake[colors + 3] = wakeStrength(style, sample.speed);
    brightest = Math.max(brightest, wake[colors + 3]);
    if (i % wakeBlockSize === 0 || i === last) {
      wakeEnds[block++] = wakeDeadline(i * dt, duration, brightest);
      brightest = 0;
    }
  }
  return { heads, wake, wakeEnds, envelope };
}

export function trainBounds({ track }) {
  const first = track[0];
  const last = track[track.length - 1];
  const position = first.position.map((value, i) => (value + last.position[i]) / 2);
  // Both the instantaneous and mean transport speeds are convex mixtures
  // of initial wind and background drift. Enclose both extrema, including
  // quantization, to cover every age without reprojecting individual knots.
  const wind = first.wind.map((value, i) =>
    (value - first.perturbation[i] + last.wind[i] - last.perturbation[i]) / 2);
  const driftVelocity = [0, 0, 0], previousDrift = [0, 0, 0];
  let radius2 = 0, windRadius2 = 0, spread = 0, diffusion = 0;
  let previous = first, chord2 = 0, shear2 = 0;
  for (const point of track) {
    radius2 = Math.max(radius2, squaredDistance(point.position, position));
    for (let k = 0; k < 3; k++) driftVelocity[k] = point.wind[k] - point.perturbation[k];
    windRadius2 = Math.max(windRadius2, squaredDistance(point.wind, wind), squaredDistance(driftVelocity, wind));
    spread = Math.max(spread, point.initialSpread);
    diffusion = Math.max(diffusion, point.diffusion);
    chord2 = Math.max(chord2, squaredDistance(point.position, previous.position));
    if (point !== first) shear2 = Math.max(shear2, squaredDistance(point.wind, previous.wind),
      squaredDistance(driftVelocity, previousDrift));
    for (let k = 0; k < 3; k++) previousDrift[k] = driftVelocity[k];
    previous = point;
  }
  const halfTime = (last.depositedAt - first.depositedAt) / 2;
  const windRadius = Math.sqrt(windRadius2) + windError;
  const drift = Math.hypot(...wind) * halfTime;
  // Inline the two vectors in each bound. This avoids transferring and
  // chasing two extra arrays per train on every visibility pass.
  return { x: position[0], y: position[1], z: position[2],
    vx: wind[0], vy: wind[1], vz: wind[2], radius: Math.sqrt(radius2) + drift, windRadius,
    chord: Math.sqrt(chord2) + 2 * (drift + windRadius * halfTime), shear: Math.sqrt(shear2) + 2 * windError,
    oldest: first.depositedAt, midpoint: first.depositedAt + halfTime,
    spread: spread + expansionStep / 2, diffusion };
}

// Store a shared endpoint once. The vertex shader reconstructs the two
// endpoint records for a span. Expiry belongs to the span, not the point.
export function compactTrain({ track, duration, promptEnd }, data = new Float32Array(trainLength(track.length))) {
  let peak = 0;
  for (let index = 0; index < track.length; index++) {
    const p = track[index];
    writeEndpoint(data, index * endpointStride, p, duration);
    peak = Math.max(peak, p.vapor);
  }
  return { data, emission: { peak: columnYield(peak), promptEnd, duration,
    last: track.at(-1).depositedAt } };
}

const expansionRange = trainEmission.expandedSigma - trainEmission.initialSigma;
const expansionStep = expansionRange / 255;

export function packTransport(point) {
  return packColor((point.initialSpread - trainEmission.initialSigma) / expansionRange, point.loss, point.oxidant);
}

function writeEndpoint(data, offset, point, lifetime) {
  const position = offset + trainField.position * rgba;
  const wind = offset + trainField.wind * rgba;
  const emission = offset + trainField.emission * rgba;
  const mixing = offset + trainField.mixing * rgba;
  writeVector(data, position, point.position);
  data[position + 3] = point.depositedAt;
  for (let k = 0; k < 3; k++) data[wind + k] = packWind(point.wind[k], point.perturbation[k]);
  data[wind + 3] = lifetime;
  data[emission] = point.greenStrength;
  data[emission + 1] = packOxygenTimes(point);
  data[emission + 2] = point.redStrength;
  data[emission + 3] = packMetalLight(metalExposure(point));
  data[mixing] = point.vapor;
  data[mixing + 1] = packMixing(point);
  data[mixing + 2] = packTransport(point);
  data[mixing + 3] = packMetalState(point);
}
