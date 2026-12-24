// SPDX-License-Identifier: AGPL-3.0-only
import { extinctionAt, visualTransmission } from '../../site/sky/extinction.js';
import assert from 'node:assert/strict';
import { direction, dot, radians } from '../../site/math.js';
import { magnitudeFlux } from '../../site/sky/photometry.js';
import {
  advanceArrivals, buildCountedMagnitudes, buildMeteorField, countedFraction, countedMagnitude, meteorFieldTarget, observedRate,
} from '../../site/meteor/meteor-sampling.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { createMeteorTrain } from '../../site/meteor/meteor-train.js';
import { trainProfile } from '../train-optics-reference.mjs';
import { sampleHead, elevation, seededRandom } from './fixtures.mjs';

const burst = advanceArrivals(0.5, 200, 0.020, 40, () => 1 - Math.exp(-1));
assert.deepEqual(burst.offsets, [0.0025, 0.0075, 0.0125, 0.0175]);
assert.equal(burst.limited, false);
assert.equal(advanceArrivals(0.1, 5000, 0.1, 40, () => 0.5).limited, true);
assert.deepEqual(advanceArrivals(0.3, 0, 0.04, 40).offsets, []);
const flatRange = meteorFieldTarget(buildMeteorField(elevation, 1), 0.5, 0.5);
const weightedRange = meteorFieldTarget(buildMeteorField(elevation, 2.2), 0.5, 0.5);
assert(Math.hypot(weightedRange[0], weightedRange[1]) < Math.hypot(flatRange[0], flatRange[1]));
assert(countedMagnitude(buildCountedMagnitudes(6.5, 2.6, -6), () => 0.5)
  > countedMagnitude(buildCountedMagnitudes(6.5, 2.2, -6), () => 0.5));
const storm = buildMeteorField(0, 2.1);
const visualAxis = direction(0, 50 * radians);
const sampleCount = 4096;
const zhr = 3430;
for (const field of [storm, buildMeteorField(4.5, 2.1)]) {
  // Compare one near-zenith and one shallow annulus with the actual flight
  // transmission, including full zenith loss and site pressure in both.
  const k = extinctionAt(field.elevation);
  for (const bin of [0, Math.floor(0.8 * field.annuli.length)]) {
    const [start, width] = field.annuli[bin];
    const radius2 = start + width / 2;
    const height = Math.sqrt(field.shell ** 2 - radius2) - 6371 - field.elevation;
    const range = Math.sqrt(radius2 + height ** 2);
    const flux = (100 / range) ** 2 * visualTransmission(height / range, k);
    const area = field.cumulative[bin] - (field.cumulative[bin - 1] ?? 0);
    assert(Math.abs(area / (Math.PI * width) - field.population ** (2.5 * Math.log10(flux))) < 1e-10);
  }
  let referenceHits = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const target = meteorFieldTarget(field, (index + 0.5) / sampleCount, index * 0.61803398875 % 1);
    if (dot(target, visualAxis) / Math.hypot(...target) >= Math.cos(52.5 * radians)) referenceHits += 1;
  }
  assert(Math.abs(observedRate(zhr, field) * referenceHits / sampleCount / zhr - 1) < 0.02,
    'An unobstructed reference field at the zenith should recover the entered ZHR at either elevation');
}
const rateAtZenith = observedRate(zhr, storm);
const atThirtyDegrees = buildMeteorField(0, 2.1, 30 * radians);
const magnitudeReference = buildCountedMagnitudes(6.5, 2.1, -18);
const almostClassic = countedFraction(buildCountedMagnitudes(5.5, 2.1, -18), magnitudeReference);
assert(Math.abs(observedRate(zhr, atThirtyDegrees, almostClassic) / rateAtZenith - 0.5 / 2.1) < 1e-5,
  'The IMO correction combines radiant elevation and the magnitude correction');
for (const r of [1, 2.1, 5]) {
  const reference = buildCountedMagnitudes(6.5, r, -12);
  const fractions = [6.5, 5.5, 4, 0, -3.95, -4, -4.05, -6, -13]
    .map(limit => countedFraction(buildCountedMagnitudes(limit, r, -12), reference));
  assert.equal(fractions[0], 1);
  assert.equal(fractions.at(-1), 0);
  assert(fractions.every((fraction, index) => !index || fraction < fractions[index - 1]),
    'The bounded detected population falls continuously as the sky brightens, including for r = 1');
  assert(fractions[6] > 0 && fractions[6] / fractions[4] > 0.8,
    'A bright sky can show rare sufficiently bright meteors without a discontinuity at limiting magnitude −4');
}
const horizonFields = [-11, -4, -2, -0.01, 0, 0.01, 2, 4].map(alt => buildMeteorField(0, 2.1, alt * radians, 99));
const horizonRates = horizonFields.map(field => observedRate(zhr, field));
assert.equal(horizonRates[0], 0, 'The visible collecting surface is fully shielded well below the horizon');
assert(horizonRates.every((rate, index) => index === 0 || rate > horizonRates[index - 1]),
  'Grazing rates remain positive before radiant rise and rise smoothly through the horizon');
assert((horizonRates[5] - horizonRates[3]) / horizonRates[4] < 0.02,
  'The rate has no discontinuity at radiant rise');
const belowHorizon = horizonFields[2];
const radiantAzimuth = 123 * radians;
const grazingRadiant = direction(radiantAzimuth, belowHorizon.radiantAltitude);
let grazingMeteor;
for (let index = 0; index < 32; index += 1) {
  const target = meteorFieldTarget(belowHorizon, (index + 0.5) / 32, index * 0.61803398875 % 1, radiantAzimuth);
  const fromCentre = [target[0], target[1], target[2] + 6371];
  assert(target[2] > 0 && dot(fromCentre, grazingRadiant) > 0,
    'Targets lie above the local horizon on the incoming side of the shell');
  assert(Math.abs(Math.hypot(...fromCentre) - 6470) < 1e-8);
  grazingMeteor ??= simulateMeteor({ radiant: grazingRadiant, entry: 20, magnitude: 1,
    maximumMass: 5.4, point: target, random: seededRandom(816 + index) });
}
assert(grazingMeteor && (grazingMeteor.samples.length - 1) * grazingMeteor.dt > 22,
  'A slow, shallow meteor should remain luminous past the former integration limit');
assert(grazingMeteor.samples.at(-1).altitude > grazingMeteor.samples[grazingMeteor.peakIndex].altitude,
  'A grazer can still glow on its way back out of the atmosphere');

const fadingGrazer = simulateMeteor({
  stream: 'geminids', radiant: grazingRadiant, entry: 35, magnitude: -3, maximumMass: 7.3, random: seededRandom(866),
  point: meteorFieldTarget(belowHorizon, 2.5 / 16, (50 * 0.61803398875) % 1, radiantAzimuth),
});
const fadingTrain = createMeteorTrain(fadingGrazer, { random: () => 0.01 });
assert(fadingTrain && !fadingTrain.persistent);
// Cross the 119 km outbound boundary of the former deposition window.
// The oxygen source now continues into thinner air with a longer rise.
const outbound = fadingTrain.track.findLast(p => p.greenRise < 0.55);
assert(outbound.greenRise > 0.35 && fadingTrain.track.at(-1).greenRise > 1);
for (const elapsed of [0.22, 0.22 + 1 / 120]) {
  const time = outbound.depositedAt + elapsed;
  assert(sampleHead(fadingGrazer, time).flux > magnitudeFlux(6));
  assert(trainProfile(outbound, elapsed, fadingTrain.duration));
  assert(fadingTrain.end > time);
}

// Check the published 100 km reference areas with our clear-sky extinction model.
for (const [population, area] of [[2.1, 44260], [2.2, 40450], [2.6, 30460]]) {
  const { referenceArea } = buildMeteorField(0, population, Math.PI / 2, 100);
  assert(Math.abs(referenceArea / area - 1) < 0.08,
    'The curved reference area and clear-sky extinction should reproduce the scale of IMO Table 7.12');
}
// IMO Handbook Table 7.5 gives example means of +2.65 at r=2 and +3.81 at r=3.
for (const [population, expected] of [[2, 2.65], [3, 3.81]]) {
  const distribution = buildCountedMagnitudes(6.5, population, -6);
  const samples = 1000;
  let sum = 0;
  for (let index = 0; index < samples; index += 1) {
    sum += countedMagnitude(distribution, () => (index + 0.5) / samples);
  }
  assert(Math.abs(sum / samples - expected) < 0.12,
    'The fitted perception function should reproduce the observed-magnitude example');
}
