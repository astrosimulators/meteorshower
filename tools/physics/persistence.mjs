// SPDX-License-Identifier: AGPL-3.0-only
import { vacuum } from '../../site/sky/extinction.js';
import { lineTransmission, spectraAt } from '../../site/meteor/spectral-transport.js';
import assert from 'node:assert/strict';
import { dot, radians } from '../../site/math.js';
import { flightStep } from '../../site/meteor/meteor-environment.js';
import { magnitudeFlux } from '../../site/sky/photometry.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { createMeteorTrain } from '../../site/meteor/meteor-train.js';
import { sampleAfterglow } from '../../site/meteor/train-source.js';
import { promptLines, trainProfile } from '../train-optics-reference.mjs';
import {
  sampleHead, radiant, elevation, point, seededRandom, siteExtinction, superfireball, train, source,
} from './fixtures.mjs';

const faintLeonid = simulateMeteor({ radiant, entry: 71, magnitude: 3, elevation, point,
  maximumMass: 7.3, random: seededRandom(210) });
const faintTrain = createMeteorTrain(faintLeonid, { random: () => 0.15 });
assert(faintTrain && !faintTrain.persistent, 'An ordinary fast Leonid can leave a prompt train');
const afterFlight = (faintLeonid.samples.length - 1) * faintLeonid.dt + 0.1;
assert(faintTrain.track.filter(segment =>
  trainProfile(segment, afterFlight - segment.depositedAt, faintTrain.duration)
).length > 2, 'The renderer preserves a soft tail even below visual threshold');

assert(faintTrain.track.every(p => promptLines(p, afterFlight + 0.25 - p.depositedAt).signal < 1),
  'A faint tail can fall below threshold without the underlying emission reaching zero');

const ordinaryLeonid = simulateMeteor({ radiant, entry: 71, magnitude: 4, elevation, point,
  maximumMass: 7.3, random: seededRandom(210) });
const ordinaryTrain = createMeteorTrain(ordinaryLeonid, { random: () => 0.08 });
assert(ordinaryTrain && !ordinaryTrain.persistent, 'A +4 Leonid can leave a brief afterglow');

const brightLeonid = simulateMeteor({ stream: 'leonids', radiant, entry: 71, magnitude: -1.5, elevation, point,
  maximumMass: 7.3, random: seededRandom(270) });
const brightDraws = [0.01, 0.997];
const brightTrain = createMeteorTrain(brightLeonid, { random: () => brightDraws.shift() ?? 0.53 });
assert(brightTrain?.persistent && brightTrain.track.some(segment =>
  (trainProfile(segment, 82 - segment.depositedAt, brightTrain.duration)?.alpha ?? 0) >= 0.015),
'A penetrating −1.5 Leonid can rarely sustain a minute-scale train like Diamond Ring');

// Isolate line-of-sight extinction from the ablation and train chemistry.
const nearHorizon = { ...superfireball, trainSamples: superfireball.trainSamples.map(sample =>
  ({ ...sample, position: [100 * Math.cos(radians), 0, 100 * Math.sin(radians)] })) };
const zenith = { ...superfireball, trainSamples: superfireball.trainSamples.map(sample =>
  ({ ...sample, position: [0, 0, 100] })) };
const trainAt = meteor => {
  const draws = [0.50, 0.999];
  return createMeteorTrain(meteor, { random: () => draws.shift() ?? 0.53 });
};

// Isolate debris power from head brightness. A warm continuum should
// respond to fragment ablation without altering oxygen or metal emission.
const withoutDust = trainAt({
  ...superfireball,
  trainSamples: superfireball.trainSamples.map(sample => ({ ...sample, dustAreaLoss: 0 })),
});
assert(withoutDust.track.every(p => p.redStrength === 0));
assert(train.track.some(p => p.redStrength > 0));
const dustAt = (height, area, dt = flightStep) => sampleAfterglow({ ...source, dt }, {
  depositionAltitude: height, depositedMass: 1e-7, speed: 60, power: 1500, dustAreaLoss: area,
}, 1, lineTransmission(0, spectraAt(vacuum).line)).redStrength;
assert.equal(dustAt(75, 1), 0);
assert.equal(dustAt(105, 1), 0);
assert(dustAt(90, 1) > dustAt(94, 1));
assert.equal(dustAt(90, 1), dustAt(90, 0.5, flightStep / 2));
assert.equal(dustAt(90, 2), 2 * dustAt(90, 1));
assert(train.track.every((s, i) => s.metalStrength === withoutDust.track[i].metalStrength
  && s.greenStrength === withoutDust.track[i].greenStrength));
const distantTrain = trainAt({ ...superfireball, magnitude: 4 });
assert.equal(distantTrain.duration, train.duration, 'Observer brightness must not control the physical lifetime');
assert(distantTrain.persistent && distantTrain.track.every((segment, i) => segment.vapor === train.track[i].vapor
  && segment.greenStrength === train.track[i].greenStrength));
const otherTrain = createMeteorTrain(superfireball, { random: () => 0.1 });
for (const [index, { position: [x, y, z], wind }] of train.track.entries()) {
  assert(Math.abs(dot(wind, [x, y, z + superfireball.observerRadius])) < 1e-10,
    'Advection must be tangential to the local atmospheric shell');
  assert.deepEqual(wind, otherTrain.track[index].wind, 'Nearby trains must encounter the same wind');
}
const horizonTrain = trainAt(nearHorizon);
const zenithTrain = trainAt(zenith);
assert(horizonTrain?.persistent && zenithTrain?.persistent);
const at = height => lineTransmission(height, spectraAt(siteExtinction).line);
const relative = line => at(Math.sin(radians))[line] / at(1)[line];
assert(horizonTrain.track.every((sample, index) =>
  sample.vapor === zenithTrain.track[index].vapor),
'Keep late emission intrinsic until its advected position is known');
assert(zenithTrain.track.some(p => p.metalStrength > 0.1));
// At fixed projection, compare individual radiators before the display
// response. A line loses photons. It never moves to another wavelength.
for (const [channel, signal, ratio] of [
  ['oxygen', p => p.greenStrength, relative('oxygen')],
  ['dust', p => p.redStrength, relative('dust')],
  ['fast Mg', p => p.metalStrength - p.delayedMetal, relative('magnesium')],
  ['delayed Mg', p => p.delayedMetal * (1 - p.lowFraction), relative('magnesium')],
  ['cool blend', p => p.delayedMetal * p.lowFraction, relative('low')],
]) {
  const high = zenithTrain.track.map(signal);
  assert(high.some(value => value > 0), channel);
  horizonTrain.track.forEach((point, i) => {
    assert(Math.abs(signal(point) / ratio - high[i]) < 1e-6 * Math.max(1, high[i]),
      channel + ' receives extinction exactly once');
  });
}
assert(train?.persistent && train.duration >= 3500 && train.duration <= 3600,
  'A rare penetrating superfireball can leave an hour-scale optical train');
assert(train.track[0].depositedAt > 0
  && train.track[0].position === superfireball.samples[Math.round(train.track[0].depositedAt / superfireball.dt)].position,
  'Train deposition must still align with the flight after retaining its faint lead-in');
assert(superfireball.samples[0].altitude > 140 && superfireball.samples[0].flux < superfireball.peak * 0.0001,
  'The bright fireball should keep its modeled light before the ablation flare');
assert.equal(sampleHead(superfireball, 0).flux, 0,
  'A bright sample at the upper integration boundary should fade in');
const leadIn = [0.05, 0.10, 0.20, 0.35].map(age => sampleHead(superfireball, age).flux);
assert(leadIn.every((flux, index) => flux > (leadIn[index - 1] ?? 0)) && leadIn.at(-1) < magnitudeFlux(-5));
assert.equal(sampleHead(superfireball, superfireball.peakIndex * superfireball.dt).flux, superfireball.peak,
  'The startup display blend should preserve the fireball peak');
const fireballEnd = (superfireball.samples.length - 1) * superfireball.dt;
assert(superfireball.samples.at(-1).flux < superfireball.peak * 0.001,
  'The bright fireball should retain its physical decay before the integration boundary');
const finalHead = sampleHead(superfireball, fireballEnd - 0.001);
assert(finalHead.flux < magnitudeFlux(5),
  'The displayed head should be faint before the last bright physical sample expires');
const lowSegment = train.track.reduce((best, segment) => segment.vapor > best.vapor ? segment : best);
const early = trainProfile(lowSegment, 6, train.duration);
const delayed = trainProfile(lowSegment, 90, train.duration);
const late = trainProfile(lowSegment, 3100, train.duration);
assert(lowSegment.wind.some(component => component !== 0));
assert(early && delayed && late);
assert(early.spreadKm < delayed.spreadKm && delayed.spreadKm < late.spreadKm);
assert(late.alpha < delayed.alpha);
assert.equal(trainProfile(lowSegment, train.duration + 1, train.duration), null);
const highEnding = { ...superfireball, trainSamples: superfireball.trainSamples.filter(sample => sample.depositionAltitude > 93.5) };
assert(!createMeteorTrain(highEnding, { random: () => 0 })?.persistent);
const ascendingTrainPath = { ...superfireball, trainSamples: [...superfireball.trainSamples, ...highEnding.trainSamples.toReversed()] };
assert(createMeteorTrain(ascendingTrainPath, { random: () => 0 })?.persistent,
  'A grazer that deposits material below 93.5 km can form a train even if it emerges above that layer');

const youngTrain = { ...lowSegment, greenStrength: 1 };
const quietTrain = { ...youngTrain, initialSpread: 0.020, diffusion: 0.000012 };
assert.equal(trainProfile(youngTrain, 0.5, train.duration).spreadKm,
  trainProfile(quietTrain, 0.5, train.duration).spreadKm,
  'A fresh persistent train starts with the same spread as a brief afterglow');
assert(trainProfile(youngTrain, 90, train.duration).spreadKm > trainProfile(quietTrain, 90, train.duration).spreadKm,
  'Older turbulent trains should continue to expand');
