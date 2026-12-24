// SPDX-License-Identifier: AGPL-3.0-only
import { promptExposure, trainDisplay } from '../../site/meteor/train-display.js';
import { vacuum } from '../../site/sky/extinction.js';
import { lineTransmission, spectraAt } from '../../site/meteor/spectral-transport.js';
import assert from 'node:assert/strict';
import { direction, radians } from '../../site/math.js';
import { flightStep } from '../../site/meteor/meteor-environment.js';
import { magnitudeFlux } from '../../site/sky/photometry.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { createMeteorTrain } from '../../site/meteor/meteor-train.js';
import { trainEmission } from '../../site/meteor/train-emission.js';
import { promptExpiry } from '../../site/meteor/train-lifetime.js';
import { vaporColumn, sampleAfterglow } from '../../site/meteor/train-source.js';
import { oxygenScale } from '../../site/meteor/train-photometry.js';
import { oxygenLight, promptLines, trainProfile } from '../train-optics-reference.mjs';
import {
  timeBase, riseScale, lifetimeScale, packOxygenTimes, packMetalLight, packMetalState, metalRootScale, depletionRange,
} from '../../site/meteor/meteor-gpu-layout.js';
import { seededRandom, promptTrain, highSegment, maxima, source } from './fixtures.mjs';

// A single photometric peak can leave two spatially distinct maxima.
function singlePeakAfterglow(seed) {
  const perRandom = seededRandom(seed);
  const per = simulateMeteor({ stream: 'perseids', entry: 59, magnitude: -4, maximumMass: 3.4,
    radiant: direction(0, 50 * radians), point: [0, 99, 98.24], random: perRandom });
  const perTrain = createMeteorTrain(per, { random: perRandom });
  assert(perTrain && !perTrain.persistent && !per.samples.some(p => p.breakup));
  assert.equal(maxima(per.samples.map(p => p.flux)).filter(i => per.samples[i].flux > 0.01 * per.peak).length, 1);
  const time = per.peakIndex * per.dt + 0.55;
  const emissionAt = p => promptLines(p, time - p.depositedAt).signal;
  const profile = perTrain.track.map(emissionAt);
  const peaks = maxima(profile).filter(i => profile[i] >= 1);
  if (peaks.length === 1) return { depth: 1 };
  assert.equal(peaks.length, 2);
  const [high, low] = peaks;
  const depth = Math.min(...profile.slice(high, low)) / Math.min(profile[high], profile[low]);
  const upper = perTrain.track[high], lower = perTrain.track[low];
  assert(emissionAt({ ...upper, greenStrength: 0 }) < 0.25 * profile[high]);
  assert(emissionAt({ ...lower, metalStrength: 0, delayedMetal: 0 }) < 0.5 * profile[low]);
  return { lower, depth };
}
const { lower, depth } = singlePeakAfterglow(681);
assert(depth < 0.6);
assert(singlePeakAfterglow(159).depth < magnitudeFlux(0.5), 'Distinct regions can emerge without another head peak');
assert(singlePeakAfterglow(132).depth > magnitudeFlux(0.5), 'Overlapping lines fill the weak dip');
// Isolate the metal component. With the same initial amplitude, the
// cooler high-yield case must bridge the oxygen and the persistent phases.
const delayedColumn = { ...lower, greenStrength: 0, redStrength: 0, vapor: 0, metalStrength: 40, delayedMetal: 24 };
const rapidColumn = { ...delayedColumn, delayedMetal: 0 };
const metalAt = (p, t) => trainProfile(p, t, 4);
assert(metalAt(delayedColumn, 0.05).alpha < metalAt(rapidColumn, 0.05).alpha);
assert(promptLines(delayedColumn, 1).metal > 10 * promptLines(rapidColumn, 1).metal);
assert((metalAt(delayedColumn, 1.5).color >> 16) > (metalAt(delayedColumn, 0.2).color >> 16));
// Same column sampled for half the interval, twice the column at fixed
// speed, and the same vapor in thinner air.
const deposit = { depositedMass: 1e-6, speed: 59, depositionAltitude: 93 };
const recombinedColumn = (sample, dt) => vaporColumn(sample, dt).recombined;
const column = recombinedColumn(deposit, flightStep);
assert(column > 0);
assert.equal(recombinedColumn({ ...deposit, depositedMass: 0 }, flightStep), 0);
assert.equal(recombinedColumn({ ...deposit, depositedMass: 5e-7 }, flightStep / 2), column);
assert(recombinedColumn({ ...deposit, depositedMass: 2e-6 }, flightStep) > 3.9 * column);
assert(recombinedColumn({ ...deposit, depositionAltitude: 107 }, flightStep) < column);
const localLoss = vaporColumn(deposit, flightStep).depletion;
assert(localLoss > 0 && localLoss < vaporColumn({ ...deposit, depositedMass: 2e-6 }, flightStep).depletion);
assert.equal(localLoss, vaporColumn({ ...deposit, depositedMass: 5e-7 }, flightStep / 2).depletion);
assert.equal(vaporColumn({ ...deposit, speed: 10 }, flightStep).depletion, 0);
// The low-speed ionization estimate goes to zero at threshold and
// joins the visual fit continuously. Slowing fragments can cross both.
const columnAt = speed => recombinedColumn({ ...deposit, speed }, flightStep);
assert.equal(columnAt(9), 0);
assert.equal(columnAt(10), 0);
assert(columnAt(11) > 0 && columnAt(11) < columnAt(20) && columnAt(20) < columnAt(30));
assert(Math.abs(columnAt(30 - 1e-6) / columnAt(30) - 1) < 1e-6);

assert(promptTrain && !promptTrain.persistent && promptTrain.duration === trainEmission.promptEnd);

const greenGlow = trainProfile(highSegment, 0.28, promptTrain.duration);
assert(greenGlow);
const trainRed = greenGlow.color >> 16;
const trainGreen = (greenGlow.color >> 8) & 255;
assert(trainGreen > trainRed);
const redSegment = promptTrain.track.reduce((best, segment) =>
  segment.redStrength > best.redStrength ? segment : best);
assert(redSegment.redStrength < 1, 'Ordinary breakup dust alone stays below the visual threshold');
assert(trainProfile(redSegment, 0.3, promptTrain.duration));
assert((trainProfile(redSegment, 2, promptTrain.duration)?.alpha ?? 0) < 0.002);
// Test the physical decay away from the low-opacity display taper.
const isolatedOxygen = { ...highSegment, redStrength: 0, metalStrength: 0, delayedMetal: 0 };
const oxygenAt = t => promptLines(isolatedOxygen, t).signal;
const ratio = oxygenAt(1.0) / oxygenAt(0.4);
const oxygenRise = t => -Math.expm1(-t / highSegment.greenRise);
assert(Math.abs(ratio - Math.exp(-0.6 * highSegment.greenDecayRate) * oxygenRise(1.0) / oxygenRise(0.4)) < 1e-8);
assert.equal(trainProfile(highSegment, 3, promptTrain.duration), null);
assert(redSegment.greenDecayRate > highSegment.greenDecayRate,
  'Lower-altitude segments lose excited oxygen more rapidly');

// Green formation depends on local O₂. Rate constants and the speed
// table are independent of how a particular flight reached this state.

const parcel = (height, speed, mass = 1e-7) => sampleAfterglow(source, {
  depositionAltitude: height, depositedMass: mass, speed, power: 1500, dustAreaLoss: 0,
}, 1, lineTransmission(0, spectraAt(vacuum).line));
const oxygenReference = parcel(105, 60);
const sodiumInventory = { ...source, spectrum: { ...source.spectrum, mass: 1e-3, earlyRelease: 1 } };
const releaseAt = mass => sampleAfterglow(sodiumInventory, { ...deposit, mass, power: 1500, dustAreaLoss: 0 }, 1, lineTransmission(0, spectraAt(vacuum).line));
assert(releaseAt(1e-3).lowFraction > releaseAt(1e-5).lowFraction);
assert.equal(releaseAt(1e-3).metalStrength, releaseAt(1e-5).metalStrength);
assert(Math.abs(oxygenReference.greenRise - 1 / (2.5e-11 * 7.9e11)) < 1e-10);
assert(Math.abs(oxygenReference.greenStrength - oxygenScale * 0.91) < 1e-8);
assert(Math.abs(1 / parcel(95, 60).greenDecayRate - 0.21) < 0.05);
assert(oxygenLight(oxygenReference, 0.10) > oxygenLight(oxygenReference, 0.02));
assert(oxygenLight(oxygenReference, 0.15) > oxygenLight(oxygenReference, 0.4));
assert(parcel(105, 60, 1e-4).greenDecayRate > oxygenReference.greenDecayRate);
assert(parcel(105, 60, 1e-4).greenRise === oxygenReference.greenRise);
for (const speed of [11, 20, 35, 41, 59, 71]) {
  for (let h = 80; h <= 145; h += 5) {
    const p = parcel(h, speed);
    assert(p.greenRise > parcel(h - 1, speed).greenRise);
    assert(p.greenDecayRate < parcel(h - 1, speed).greenDecayRate);
    const packed = Math.fround(packOxygenTimes(p));
    const rise = (Math.floor(packed / timeBase) / riseScale) ** 2;
    const lifetime = (packed % timeBase / lifetimeScale) ** 2;
    assert(rise > 0 && Math.abs(Math.sqrt(rise) - Math.sqrt(p.greenRise)) < 1 / riseScale);
    assert(lifetime <= 1 / p.greenDecayRate && 1 / p.greenDecayRate - lifetime < 0.002);
    assert(p.coolingTime > parcel(h - 1, speed).coolingTime);
    const state = Math.fround(packMetalState(p));
    assert(Math.abs(Math.floor(state / 65536) / 255 - p.lowFraction) <= 0.5 / 255);
    assert(Math.abs((Math.floor(state / 256) % 256) / 255 - 1 / (1 + p.coolingTime)) <= 0.5 / 255);
    const loss = (state % 256) / 255 - Math.sqrt(p.depletion / depletionRange);
    assert(loss >= 0 && loss < 1 / 255);
    const light = promptExposure(p);
    const code = Math.fround(packMetalLight(light));
    const fastError = Math.sqrt(light.metalStrength - light.delayedMetal) - Math.floor(code / timeBase) / metalRootScale;
    const slowError = Math.sqrt(light.delayedMetal) - code % timeBase / metalRootScale;
    assert(fastError >= 0 && fastError < 1 / metalRootScale && slowError >= 0 && slowError < 1 / metalRootScale);
  }
}

// The lower metal emission can rise well after the immediate flash.
const metalOnly = { ...highSegment, greenStrength: 0, redStrength: 0, vapor: 0,
  metalStrength: 1, delayedMetal: 0, depositedAt: 0 };
const cooling = { ...metalOnly, delayedMetal: 1, lowFraction: 0, depletion: 0, depositedAt: 0.035 };
const metalSignal = (point, age) => promptLines(point, age).signal;
assert(metalSignal(metalOnly, 0.09) > metalSignal(metalOnly, 0.4));
assert(metalSignal(cooling, 0.1) < metalSignal(cooling, 0.4));
const tailFraction = metalSignal(cooling, 2.7) / metalSignal(cooling, 0.4);
assert(tailFraction > 0.08 && tailFraction < 0.14);
const metalTint = coolingTime => promptLines({ ...cooling, lowFraction: 0.25, coolingTime }, 0.8);
assert(metalTint(0.03).cooled > metalTint(0.9).cooled);
assert.equal(metalTint(0.03).lowLight, metalTint(0.9).lowLight);
assert.equal(metalTint(0.03).metal, metalTint(0.9).metal);

// Culling must bound mixtures inside a span, even if the brightest
// endpoint also decays fastest.
const brightEdge = { ...metalOnly, greenStrength: 1.2, greenDecayRate: 9, redStrength: 0.45,
  lowFraction: 0, depletion: 1.3 };
for (const fraction of [0, 0.03, 0.3, 1]) {
  const faintEdge = { ...cooling, greenDecayRate: 1 / 0.74, metalStrength: fraction, delayedMetal: fraction, lowFraction: 1 };
  const end = promptExpiry(brightEdge, faintEdge);
  const left = promptExposure(brightEdge), right = promptExposure(faintEdge);
  for (const weight of [0, 0.25, 0.5, 0.75, 1]) {
    // The shader interpolates display amplitudes and lifetimes, not raw rates.
    const source = {};
    for (const key of Object.keys(left)) source[key] = left[key] * (1 - weight) + right[key] * weight;
    const lifetime = (1 - weight) / brightEdge.greenDecayRate + weight / faintEdge.greenDecayRate;
    const point = { ...brightEdge, greenDecayRate: 1 / lifetime, lowFraction: weight,
      depletion: brightEdge.depletion * (1 - weight) };
    const age = end - weight * faintEdge.depositedAt;
    assert(promptLines(point, age, source).signal <= trainDisplay.cutoff + 1e-10);
  }
}

const brightPromptSegment = { ...highSegment, greenStrength: 300, greenDecayRate: 1 / 0.74 };
// An unusually bright parcel can still be detectable after the color has
// mostly faded. Test the physical signal and the display response separately.
assert(promptLines(brightPromptSegment, 3.6).signal > 1);
const residual = trainProfile(brightPromptSegment, 3.6, promptTrain.duration);
assert(residual && residual.alpha < 0.01);
assert(promptExpiry(brightPromptSegment, brightPromptSegment) > brightPromptSegment.depositedAt + 3.6);
assert.equal(trainProfile(brightPromptSegment, 3.999, 4), null,
  'A bright short-lived train must fade before reaching its duration limit');
