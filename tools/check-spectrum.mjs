// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { extinctionAt, opticalPath, vacuum, visualLoss } from '../site/sky/extinction.js';
import { spectraAt, spectralStride, spectralOffset, intervals, spectralRow, lineTransmission } from '../site/meteor/spectral-transport.js';
import { lineTint } from './train-optics-reference.mjs';
import { sampleMaterial } from '../site/meteor/meteor-material.js';
import { bandStrengths, meteorColor, sampleSpectrum, sodiumRelease, sourceTerms } from '../site/meteor/meteor-spectrum.js';
import { solveMeteorBatch } from '../site/meteor/meteor-flight.js';
import { receiveMeteorBatch } from '../site/meteor/meteor-batch.js';
import { createFlightHead, sampleFlight } from '../site/meteor/flight-exposure.js';

function body(stream, mass = 0.1, magnitude = -10, grain = 0.5, lines = [0.5, 0.5]) {
  const material = sampleMaterial(stream, () => grain);
  return sampleSpectrum(stream, material, mass, magnitude, () => lines.shift());
}

// The peak of the Mg band and the increased Na/Mg ratio on the slow side
// should remain independent of any particular stream's sodium inventory.
const bands = body('perseids', 0.1, -8).bands;
const bright = body('perseids', 0.1, -14).bands;
const strength = (speed, fit = bands) => bandStrengths(speed, fit);
assert(strength(25).magnesium > Math.max(strength(15).magnesium, strength(35).magnesium));
assert(strength(15).naMg > 2 * strength(35).naMg);
assert(Math.abs(Math.log10(strength(35).magnesium) + 1.41) < 0.02);
assert(strength(60, bright).magnesium / strength(25, bright).magnesium >
  strength(60).magnesium / strength(25).magnesium);
assert(Math.abs(strength(23).naMg - 1.64) < 0.02);
assert(Math.abs(strength(23).feMg - 0.83) < 0.01);

const small = stream => body(stream, 1e-6);
assert(small('geminids').sodium < small('quadrantids').sodium);
assert(small('quadrantids').sodium < small('perseids').sodium);
assert(Math.abs(body('geminids').sodium - 1) < 0.1);
assert(body('draconids', 0.1, -10, 0).earlyRelease > body('draconids', 0.1, -10, 1).earlyRelease);
assert(small('leonids').earlyRelease > body('leonids').earlyRelease);
assert.equal(small('perseids').earlyRelease, 0);
for (const stream of ['leonids', 'draconids', 'quadrantids']) {
  const spectrum = small(stream);
  const fraction = (left, lost) => lost * sodiumRelease({
    mass: left * spectrum.mass, depositedMass: lost * spectrum.mass,
  }, spectrum);
  assert(fraction(1, 0.1) > fraction(0.1, 0.1));
  const total = fraction(1, 0.2) + fraction(0.8, 0.75) + fraction(0.05, 0.05);
  assert(Math.abs(total - 1) < 1e-12, 'Earlier release must conserve sodium across a disruption');
}

// Photopic projection, independent of any chosen emitting mixture.
const y = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const intrinsic = spectraAt(vacuum);
const spectralTable = intrinsic.head;
for (let i = 0; i < intrinsic.column.length; i += 4) assert(Math.abs(y(intrinsic.column.slice(i, i + 3)) - 1) < 1e-6);
// Check the same physical horizon rays as the native refraction sweep.
// The upper and lower grids meet at one node, with no spectral plateau.
for (const [km, edge, expected] of [[0, -.60923, 5.83], [1, -1.56435, 8.14],
  [4.5, -2.39464, 9.52], [9, -3.02481, 9.98]]) {
  const site = extinctionAt(km);
  const table = spectraAt(site);
  let last = Infinity;
  for (let i = 0; i <= 128; i++) {
    const height = Math.sin(edge * Math.PI / 180 * i / 128);
    const oxygen = lineTransmission(height, table.line).oxygen;
    assert(oxygen < last && oxygen > 0);
    last = oxygen;
    if (i === 128) assert(Math.abs(visualLoss(opticalPath(height, site)) - expected) < .01);
  }
  assert.equal(spectralRow(-1), 0);
  assert.equal(spectralRow(1), intervals);
  assert.equal(spectralRow(0) % 1, 0);
  for (const values of Object.values(table)) assert(values.every(Number.isFinite));
}
const sea = spectraAt(extinctionAt(0));
const { sodium, hydrogen } = spectralOffset;
assert(Math.abs(y(spectralTable.slice(sodium, sodium + 3)) - 0.766) < 0.005); // Na D
assert(Math.abs(y(spectralTable.slice(hydrogen, hydrogen + 3)) - 0.0758) < 0.002); // H alpha
for (let row = 0; row <= intervals; row++) {
  // A narrow line changes in intensity, never in chromaticity.
  const i = spectralStride * row + hydrogen;
  assert(Math.abs(sea.head[i + 1] / sea.head[i] - spectralTable[hydrogen + 1] / spectralTable[hydrogen]) < 1e-6);
}
for (const speed of [34, 35, 59, 71]) {
  const line = strength(speed);
  assert(Math.abs(line.naMg - 0.61) < 1e-8);
  assert(Math.abs(line.feMg - 0.57) < 1e-8);
}

const source = { altitude: 105, mass: 0.06, depositedMass: 1e-6 };
const color = (speed, spectrum, height = 0, changes = {}, wake = []) =>
  meteorColor({ ...source, speed, dragFraction: 1 / (1 + 0.011 * speed ** 2), ...changes },
    spectrum, [], wake, height ? sea.head : intrinsic.head, height);
const neutral = { ...body('perseids'), iron: 1, airYield: 1, excitation: 0.5, hydrogen: 0 };
// No prompt air without drag, no meteoric lines without vapor.
const gas = fraction => sourceTerms({ ...source, speed: 59, dragFraction: fraction }, neutral);
assert.equal(gas(0).air, 0);
for (const key of ['mg', 'na', 'fe', 'blueIron', 'ions', 'hydrogen']) assert.equal(gas(1)[key], 0);
const step = { ...source, speed: 59, dragFraction: 0.05 };
const half = { ...step, depositedMass: 0.5 * step.depositedMass };
assert.deepEqual(sourceTerms(step, neutral, 0.02), sourceTerms(half, neutral, 0.01));
const warm = color(18, neutral);
const fast = color(59, neutral);
assert(warm[0] > warm[2] && fast[0] > Math.max(fast[1], fast[2]));
const dense = { depositedMass: 0.001, altitude: 89 };
const ratio = ([r, g]) => r / g;
assert(ratio(color(59, neutral, 0, dense)) < ratio(fast));
const enriched = { ...neutral, hydrogen: 1 };
const cooling = [], other = [];
assert(ratio(color(59, enriched, 0, {}, cooling)) > ratio(color(59, neutral, 0, {}, other)));
assert.deepEqual(cooling, other, 'The prompt hydrogen term must end with the head');
const ions = color(59, { ...neutral, excitation: 1 }, 0, dense);
assert(ions[2] > Math.max(ions[0], ions[1]));
const green = ([r, g, b]) => g > 1.2 * Math.max(r, b);
assert(green(color(59, { ...neutral, excitation: 0 }, 0, dense)));

const valid = rgb => rgb.every(v => v >= 0 && v <= 1) && Math.abs(Math.max(...rgb) - 1) < 1e-12;
for (const stream of ['geminids', 'quadrantids', 'draconids', 'perseids', 'leonids', 'andromedids', undefined]) {
  for (const spectrum of [small(stream), body(stream, 0.1, -13, 0.2, [0, 1])]) {
    for (const height of [0, 0.0001, 0.02, 0.1, 1]) {
      let previous;
      for (let speed = 11; speed <= 72; speed += 0.25) {
        const wake = [];
        const rgb = color(speed, spectrum, height, {}, wake);
        assert(valid(rgb) && valid(wake));
        if (previous) assert(rgb.every((value, i) => Math.abs(value - previous[i]) < 0.03));
        previous = rgb;
      }
    }
  }
}

// A change in absolute exposure at constant proportions must not shift the hue.
const parcel = { greenRise: 0.05, greenDecayRate: 2, depletion: 0.4, lowFraction: 0.33, coolingTime: 0.3 };
const tint = k => lineTint({ ...parcel, greenStrength: k, redStrength: 0.1*k,
  metalStrength: k, delayedMetal: 0.7*k }, 0.5);
assert(tint(1).every((x, i) => Math.abs(x - tint(100)[i]) < 1e-12));

// Exercise observed flux integration, atmosphere and packing across a
// population. Never prescribe which random seed must produce which hue.
const angle = 50 * Math.PI / 180;
const events = receiveMeteorBatch(solveMeteorBatch({
  jobs: Array.from({ length: 96 }, (_, seed) => ({ time: 0, point: [0, 99, 98.24], seed, magnitude: -9 })),
  radiant: [Math.cos(angle), 0, Math.sin(angle)], stream: 'geminids',
  entry: 35, maximumMass: 4, elevation: 0, showTrains: true,
}));
assert.equal(events.length, 96);
for (const fps of [30, 60, 120]) {
  const peaks = events.map(({ meteor }) => {
    let peak = null;
    for (let i = 0; i < meteor.sampleCount - 1; i++) {
      const head = sampleFlight(meteor, i * meteor.dt, createFlightHead(), 1 / fps);
      if (!peak || head.flux > peak.flux) peak = head;
    }
    return peak.color;
  });
  assert(peaks.every(valid));
  assert(peaks.some(green), 'A green Geminid must be possible at 35 km/s');
  assert(peaks.some(rgb => Math.min(...rgb) > 0.9), 'A bright Geminid can also be nearly white');
}
console.log('Spectral integration, sodium release, atmospheric paths, wake separation and head colors passed');
