// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { depositColumn, durationQuantile } from '../../site/meteor/train-persistence.js';
import { columnYield, trainEmission } from '../../site/meteor/train-emission.js';
import { diffusionScale, packMixing } from '../../site/meteor/meteor-gpu-layout.js';
import { columnProfile, trainProfile } from '../train-optics-reference.mjs';
import { train } from './fixtures.mjs';

// Check the independently fitted camera-bin probabilities at the reference mass.
for (const [seconds, threshold] of [[60, -2.28151], [120, -0.89050], [300, 0.44347],
  [600, 1.74502], [900, 2.83031]]) {
  const q = 1 / (1 + Math.exp(-threshold));
  assert(Math.abs(durationQuantile(0.0004, q) - seconds) < 1e-8);
}
const masses = [0.00003, 0.0004, 0.004, 0.04, 0.4, 1, 6];
for (const rank of [0.01, 0.1, 0.5, 0.85, 0.98, 0.99999]) {
  let previous = 0;
  for (const kg of masses) {
    const seconds = durationQuantile(kg, rank);
    assert(seconds > previous && seconds >= 22 && seconds <= 3600);
    previous = seconds;
  }
}
assert(durationQuantile(0.0004, 0.90) > durationQuantile(1, 0.1), 'Mass classes should overlap');

// A narrow peak between knots must survive resampling, including when
// the shared midpoint falls exactly on a solver step. Distances in metres.
const samples = [1, 3, 200, 0, 3, 1].map((mg, i) => ({
  depositedMass: mg / 1e6, depositionAltitude: 89.4, speed: 20 + 5 * i,
}));
const column = (first, last, data = samples) => {
  const point = {};
  depositColumn(point, data, 0.01, first, last);
  return point;
};
const full = column(-0.5, 5.5);
// The observed layer has a longer upper tail. Its weighting must not
// change the energy that determines initial expansion.
for (const offset of [-3.72, 4.49]) {
  const shifted = column(-0.5, 5.5, samples.map(s => ({ ...s, depositionAltitude: 89.4 + offset })));
  assert(Math.abs(shifted.vapor / full.vapor - Math.exp(-0.5)) < 1e-12);
  assert.equal(shifted.initialSpread, full.initialSpread);
}
const distance = samples.reduce((sum, s) => sum + 10 * s.speed, 0);
assert(Math.abs(full.vapor * distance - 208) < 1e-10);
for (const boundary of [1, 2, 2.5, 4.5]) {
  const left = column(-0.5, boundary), right = column(boundary, 5.5);
  const length = samples.reduce((sum, s, i) =>
    sum + 10 * s.speed * (i === boundary ? 0.5 : Number(i < boundary)), 0);
  assert(Math.abs(left.vapor * length + right.vapor * (distance - length) - 208) < 1e-10);
}
const empty = column(-0.5, 5.5, samples.map(s => ({ ...s, depositedMass: 0 })));
assert.deepEqual(empty, { vapor: 0, ionYield: 0, initialSpread: trainEmission.initialSigma });
assert(full.initialSpread > empty.initialSpread);
assert(column(-0.5, 0.5).ionYield < column(4.5, 5.5).ionYield);
assert.equal(columnYield(0), 0);
// Isolate a mid-layer parcel from the particular altitude of the
// fixture's first sample (near 137 km, far above the active layer).
const point = { ...train.track[0], ...full, loss: 0.65, oxidant: 0.8, diffusion: trainEmission.quietDiffusion };
const signal = (vapor, age, ionYield = 1, diffusion = point.diffusion) =>
  trainProfile({ ...point, vapor, diffusion, ionYield }, age, 600)?.alpha ?? 0;
assert(signal(5, 12) > signal(5, 12, 0));
assert(Math.abs(signal(5, 90) / signal(5, 90, 0) - 1) < 0.001,
  'The plasma contribution should be negligible in a mature train');
const early = columnProfile(point, 6, 600);
const overlap = columnProfile(point, 15, 600);
assert(early.recombination > overlap.recombination && overlap.recombination > 0);
assert(early.continuum > 0 && early.continuum < overlap.continuum);
const mixed = columnProfile({ ...point, diffusion: trainEmission.turbulentDiffusion }, 15, 600);
assert(mixed.continuum > overlap.continuum && mixed.recombination === overlap.recombination);
assert.equal(columnProfile({ ...point, ionYield: 0 }, 15, 600).continuum, overlap.continuum);
assert(signal(25, 90, 1, trainEmission.turbulentDiffusion) > signal(25, 90));
let previous = 0;
for (const dose of [0.001, 0.01, 1, 10, 100, 1000]) {
  const current = signal(dose, 90);
  assert(current > previous && current < columnYield(dose));
  previous = current;
}

// Identical deposits can remain cool aloft while a lower knot is
// already warm. At late times even the most slowly cooling parcel is
// chemistry dominated. The end fade must preserve the source ratio.
const high = { ...point, vapor: 5, ionYield: 1, loss: 0, oxidant: 0 };
const low = { ...high, loss: 1, oxidant: 1 };
const blueMinusRed = (p, age) => {
  const { color } = trainProfile(p, age, 600);
  return (color & 255) - (color >> 16);
};
assert(blueMinusRed(high, 20) > 0 && blueMinusRed(low, 20) < 0);
assert(blueMinusRed(high, 90) < 0);
for (const parcel of [low, high]) {
  const mature = columnProfile(parcel, 180, 600);
  assert(mature.recombination < 0.002 * mature.continuum);
  const entering = columnProfile(parcel, 20, 600);
  const leaving = columnProfile(parcel, 20, 22);
  assert(leaving.recombination < entering.recombination && leaving.continuum < entering.continuum);
  const loss = trainEmission.minLoss + parcel.loss * (trainEmission.maxLoss - trainEmission.minLoss);
  const ratio = p => p.recombination / p.continuum;
  const differential = Math.exp(20 * (1 / 22 - 1 / 600) * loss / trainEmission.continuumDecayFraction);
  assert(Math.abs(ratio(leaving) / ratio(entering) - differential) < 1e-10);
}
const oxygenPoor = columnProfile(high, 20, 600);
const oxygenRich = columnProfile({ ...high, oxidant: 1 }, 20, 600);
assert(oxygenRich.recombination === oxygenPoor.recombination && oxygenRich.continuum > oxygenPoor.continuum);

// The atlas must never round diffusion above the CPU bounds.
for (const diffusion of [trainEmission.quietDiffusion, 0.0005, trainEmission.turbulentDiffusion]) {
  for (const ionYield of [0, 0.003, 0.5, 1]) {
    const packed = packMixing({ diffusion, ionYield });
    assert(packed < 2 ** 24 && packed === Math.fround(packed));
    const decoded = Math.floor(packed / 256) / diffusionScale;
    assert(decoded <= diffusion && diffusion - decoded < 1 / diffusionScale);
    assert(Math.abs((packed % 256 / 255) ** 2 - ionYield) < 0.004);
  }
}
