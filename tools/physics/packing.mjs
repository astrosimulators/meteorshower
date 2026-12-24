// SPDX-License-Identifier: AGPL-3.0-only
import { promptExposure, trainDisplay } from '../../site/meteor/train-display.js';
import assert from 'node:assert/strict';
import { trainEmission } from '../../site/meteor/train-emission.js';
import { trainCanGlow, promptExpiry } from '../../site/meteor/train-lifetime.js';
import { columnProfile, trainProfile } from '../train-optics-reference.mjs';
import { packetTime } from '../../site/meteor/train-atmosphere.js';
import { compactTrain, packTransport, trainBounds } from '../../site/meteor/meteor-packing.js';
import {
  packWind, windBase, driftBias, pulseScale, driftScale, windError, packMixing, packOxygenTimes,
  packMetalLight, packMetalState, rgba, endpointTexels,
} from '../../site/meteor/meteor-gpu-layout.js';
import { highSegment, train } from './fixtures.mjs';

// Both adjacent spans must reconstruct exactly the same shared endpoint.
const compact = compactTrain(train);
const bounds = trainBounds(train);
const greenKnot = { ...highSegment, vapor: 0, greenStrength: 100, greenDecayRate: 1.675 };
const boundsFor = point => compactTrain({
  track: [point], duration: train.duration, promptEnd: promptExpiry(point, point),
}).emission;
const greenBound = boundsFor(greenKnot);
assert(trainProfile(greenKnot, 2.65, train.duration));
assert(trainCanGlow(greenBound, greenKnot.depositedAt + 2.65),
  'A bright high-altitude source must survive culling');
// Two individually subthreshold signals can still light the same pixel.
// The packed train must survive culling when the combined glow is visible.
const blended = { ...greenKnot, greenStrength: 0.03, greenRise: 0.01, delayedMetal: 0,
  redStrength: 0, metalStrength: 0.24 };
const overlap = 0.10;
assert(!trainProfile({ ...blended, greenStrength: 0 }, overlap, train.duration));
assert(!trainProfile({ ...blended, metalStrength: 0, delayedMetal: 0 }, overlap, train.duration));
assert(trainProfile(blended, overlap, train.duration));
assert(trainCanGlow(boundsFor(blended), blended.depositedAt + overlap));
// Individually invisible plasma and chemical light add in a weak column.
// The worker and the GPU must agree that this span is still alive.
const weak = { ...greenKnot, greenStrength: 0, redStrength: 0, metalStrength: 0, delayedMetal: 0,
  vapor: 0.000004, ionYield: 1, initialSpread: trainEmission.initialSigma, diffusion: trainEmission.quietDiffusion };
const joint = columnProfile(weak, 12, train.duration);
assert(joint.recombination < trainDisplay.cutoff && joint.continuum < trainDisplay.cutoff);
assert(trainProfile(weak, 12, train.duration));
assert(trainCanGlow(boundsFor(weak), weak.depositedAt + 12));
assert.equal(compact.data.length, train.track.length * endpointTexels * rgba);
for (const [i, point] of train.track.entries()) {
  const state = packTransport(point);
  assert.equal(state, Math.fround(state));
  assert(Math.abs((state >> 8 & 255) / 255 - point.loss) <= 0.5 / 255);
  assert(Math.abs((state & 255) / 255 - point.oxidant) <= 0.5 / 255);
  const offset = i * endpointTexels * rgba;
  const light = promptExposure(point);
  const packed = point.wind.map((v, j) => packWind(v, point.perturbation[j]));
  const driftWind = [], packetWind = [];
  for (const [j, code] of packed.entries()) {
    assert(code >= 0 && code < 2 ** 24 && code === Math.fround(code));
    const drift = (Math.floor(code / windBase) - driftBias) / driftScale;
    const pulse = (code % windBase - windBase / 2) / pulseScale;
    driftWind.push(drift);
    packetWind.push(pulse);
    assert(Math.abs(drift + pulse - point.wind[j]) <= windError);
    assert(Math.abs(pulse - point.perturbation[j]) <= 0.5 / pulseScale);
  }
  // The same sphere must enclose the GPU paths as the packet disperses.
  for (const elapsed of [0, packetTime, 3600]) {
    const age = point.depositedAt + elapsed;
    const offset = point.position.map((v, axis) =>
      v + elapsed * (driftWind[axis] + packetWind[axis] * packetTime / (elapsed + packetTime))
      - [bounds.x, bounds.y, bounds.z][axis] - [bounds.vx, bounds.vy, bounds.vz][axis] * (age - bounds.midpoint));
    assert(Math.hypot(...offset) <= bounds.radius + bounds.windRadius * (age - bounds.oldest) + 1e-9);
  }
  const expected = Float32Array.of(...point.position, point.depositedAt, ...packed, train.duration,
    point.greenStrength, packOxygenTimes(point), point.redStrength, packMetalLight(light),
    point.vapor, packMixing(point), packTransport(point), packMetalState(point));
  assert.deepEqual(compact.data.subarray(offset, offset + expected.length), expected);
}
for (const [i, p] of train.track.entries()) {
  assert(!trainProfile({ ...p, vapor: 0 }, trainEmission.promptEnd, train.duration),
    'Mature cache must not suppress visible prompt emission');
  for (const elapsed of [0.1, 1, 3, 8, 18, 35, 65, 140, 420, train.duration - 0.1]) {
    if (!trainProfile(p, elapsed, train.duration)) continue;
    const time = elapsed + p.depositedAt;
    assert(trainCanGlow(compact.emission, time), 'An emitting sample must survive its train bound');
    if (i) assert(train.spanEnds[i - 1] >= time);
    if (i < train.spanEnds.length) assert(train.spanEnds[i] >= time);
  }
}
assert(!trainCanGlow(compact.emission, compact.emission.last + train.duration + 1),
  'An expired train must leave the draw batch');
