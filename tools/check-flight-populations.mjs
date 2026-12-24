// SPDX-License-Identifier: AGPL-3.0-only
// A controlled sample of all six material populations. The bounds catch
// integration regressions. They are not observational confidence intervals.
import assert from 'node:assert/strict';
import { createShowerState } from '../site/showers/shower-state.js';
import { luminousEfficiencyAt } from '../site/meteor/meteor-environment.js';
import { maximumBreakups } from '../site/meteor/meteor-material.js';
import { recordsPerRow } from '../site/meteor/meteor-gpu-layout.js';
import { simulateMeteor } from '../site/meteor/meteor-ablation.js';
import { buildCountedMagnitudes, buildMeteorField, countedMagnitude, meteorFieldTarget } from '../site/meteor/meteor-sampling.js';
import { createMeteorTrain } from '../site/meteor/meteor-train.js';
import { solveFlight } from '../site/meteor/meteor-flight.js';
import { oxygenLight, promptLines } from './train-optics-reference.mjs';

const { presets } = createShowerState();
const sampleSize = 1200;
const altitude = 50 * Math.PI / 180;
const radiant = [Math.cos(altitude), 0, Math.sin(altitude)];
const populations = [
  ['leonids-2001', 102, 108], ['perseids', 98, 105],
  ['quadrantids', 89, 95], ['geminids', 87, 94],
  ['draconids-1933', 92, 98], ['andromedids-1872', 90, 97],
];

function generator(index) {
  let state = index * 512323 + 7386;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function checkFlight({ samples, peakIndex, peak, entry, dt }) {
  const first = samples[0];
  assert(first.speed <= entry * (1 + Number.EPSILON));
  assert.equal(samples[peakIndex].flux, peak);
  assert(samples.filter(p => p.breakup).length <= maximumBreakups);
  const efficiency = luminousEfficiencyAt(entry);
  for (let i = 0; i < samples.length; i++) {
    const point = samples[i];
    assert(point.flux >= 0 && point.flux <= peak);
    assert(point.depositedMass >= 0 && point.depositedMass <= point.mass);
    assert(point.dragFraction >= 0 && point.dragFraction <= 1 + 1e-12);
    assert(point.dustFraction >= 0 && point.dustFraction <= 1 + 1e-12);
    if (!i) continue;
    const previous = samples[i - 1];
    // Different pieces can dominate successive samples. No component
    // accelerates, but the combined light can shift to a faster survivor.
    assert(point.speed > 0 && point.speed <= entry * (1 + 1e-12));
    assert(Math.abs(previous.mass - previous.depositedMass - point.mass) < first.mass * 1e-12);
    const loss = previous.power * dt / efficiency;
    assert(Math.abs(previous.energy - loss - point.energy) < first.energy * 1e-12);
    const along = previous.position.map((x, k) => x - point.position[k]);
    const step = Math.hypot(...along);
    assert(Math.abs(step - previous.speed * dt) < 1e-10);
    assert(along[2] > 0);
  }
}

for (const [id, low, high] of populations) {
  const { stream, speed: entry, targetAltitude, maximumMass, r } = presets[id];
  const field = buildMeteorField(0, r, altitude, targetAltitude);
  const distribution = buildCountedMagnitudes(6.5, r, -20);
  let solved = 0;
  let peakHeight = 0;
  let persistent = 0;
  for (let i = 0; i < sampleSize; i++) {
    const random = generator(i);
    const magnitude = countedMagnitude(distribution, random);
    const point = meteorFieldTarget(field, random(), random());
    const meteor = simulateMeteor({ stream, radiant, entry, magnitude, maximumMass, point, random, distribution });
    if (!meteor) continue;
    checkFlight(meteor);
    solved++;
    peakHeight += meteor.samples[meteor.peakIndex].altitude;
    const train = createMeteorTrain(meteor, { random });
    if (train) {
      assert(train.track.length <= recordsPerRow);
      assert(train.track.every(p => Number.isFinite(p.redStrength) && p.redStrength >= 0
        && Number.isFinite(p.vapor) && p.vapor >= 0 && p.ionYield >= 0 && p.ionYield <= 1
        && p.loss >= 0 && p.loss <= 1 && p.oxidant >= 0 && p.oxidant <= 1
        && (train.persistent || (p.vapor === 0 && p.ionYield === 0))
        && Number.isFinite(p.metalStrength)
        && p.delayedMetal >= 0 && p.delayedMetal <= p.metalStrength
        && p.lowFraction > 0 && p.lowFraction < 1 && p.depletion >= 0 && p.depletion < 4
        && Number.isFinite(p.coolingTime) && p.coolingTime > 0));
      for (const sample of meteor.trainSamples) {
        if (sample.breakup && sample.position[2] > 0) assert(train.track.some(p => p.position === sample.position));
      }
    }
    if (train?.persistent) {
      persistent++;
      assert(train.duration >= 22 && train.duration <= 3600);
      assert(meteor.trainSamples.some(sample => sample.depositionAltitude <= 93.5 && sample.depositedMass > 0));
    }
  }
  const mean = peakHeight / solved;
  console.log(id, solved, 'solved, mean peak', mean.toFixed(1), 'km,', persistent, 'long components');
  assert(solved > 0.99 * sampleSize && mean > low && mean < high && persistent > 0, id);
}

const trials = 60;
function referenceFlight(id, magnitude, seed, showTrains = true) {
  const { stream, speed: entry, maximumMass } = presets[id];
  return solveFlight({ seed, magnitude, point: [0, 99, 98.24] },
    { stream, radiant, entry, maximumMass, elevation: 0, showTrains });
}

// Compare both an early exposure and the integrated green profile.
// The spectroscopic heights do not specify an equal-age camera gate.
// The integral of (1 − exp(−t/τ)) exp(−Lt) is 1 / (L (1 + τL)).
function greenPeaks(id) {
  const early = [], integrated = [], peakTimes = [];
  for (let seed = 1; seed <= trials; seed++) {
    const { solved } = referenceFlight(id, 1, seed, false);
    // Isolate the height distribution before display mapping.
    const deposition = createMeteorTrain(solved, { random: () => 0 });
    assert(Math.abs(solved.absoluteMagnitude) < 0.5);
    assert(deposition);
    const highest = light => deposition.track.reduce((a, b) => light(a) > light(b) ? a : b);
    const height = p => solved.trainSamples[Math.round((p.depositedAt - solved.trainStart) / solved.dt)].depositionAltitude;
    early.push(height(highest(p => oxygenLight(p, 0.1))));
    const parcel = highest(p => p.greenStrength / (p.greenDecayRate * (1 + p.greenRise * p.greenDecayRate)));
    integrated.push(height(parcel));
    peakTimes.push(parcel.greenRise * Math.log1p(1 / (parcel.greenRise * parcel.greenDecayRate)));
  }
  const median = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const result = { early: median(early), integrated: median(integrated), time: median(peakTimes) };
  console.log(id, 'O I 557.7 nm, early / integrated km, local peak ms',
    result.early.toFixed(1), result.integrated.toFixed(1), Math.round(1000 * result.time));
  return result;
}

const gem = greenPeaks('geminids');
const qua = greenPeaks('quadrantids');
const per = greenPeaks('perseids');
const leo = greenPeaks('leonids-2001');
assert(Math.abs(gem.integrated - 95) < 3 && Math.abs(per.integrated - 106) < 3);
assert(gem.early < qua.early && qua.early < per.early && per.early < leo.early);
assert(per.time > 0.05 && per.time < 0.20);
assert([gem, qua, per, leo].every(p => p.integrated > p.early));

// Count gas still emitting after the last head sample. The CPU reference
// measures source strength in a dark reference aperture without the moving wake.
function afterglows(id, magnitude) {
  let count = 0;
  for (let seed = 1; seed <= trials; seed++) {
    const { solved, deposition } = referenceFlight(id, magnitude, seed);
    if (!deposition) continue;
    const time = (solved.samples.length - 1) * solved.dt + 0.12;
    const emitting = deposition.track.some(p =>
      promptLines(p, time - p.depositedAt).signal >= 1);
    if (emitting) {
      assert(deposition.end > time);
      count++;
    }
  }
  return count;
}

const signals = new Map();
for (const [id] of populations) {
  const counts = [0, -1, -2, -3].map(mag => afterglows(id, mag));
  console.log(id, 'emitting at +120 ms per', trials, 'trials, mag 0 to −3', ...counts);
  signals.set(presets[id].stream, counts);
}

// Both intermediate streams can retain lower metal emission at −2.
// Their total need not sort by speed when their metal columns differ.
const geminids = signals.get('geminids');
const quadrantids = signals.get('quadrantids');
for (const signal of [geminids, quadrantids]) {
  assert(signal[2] > trials / 4 && signal[3] >= signal[2] && signal[2] > signal[1]);
}
assert(geminids[1] > 0 && quadrantids[1] > 0);
for (const stream of ['leonids', 'perseids']) {
  assert(signals.get(stream).every(n => n > trials * 0.6));
}
for (const stream of ['draconids', 'andromedids']) {
  assert(signals.get(stream)[2] < Math.min(geminids[2], quadrantids[2]));
}
