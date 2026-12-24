// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { direction, dot, radians } from '../../site/math.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { queueMeteorHeadEffects } from '../../site/meteor/meteor-renderer.js';
import { createFlightHead, sampleFlight } from '../../site/meteor/flight-exposure.js';
import { trainBounds } from '../../site/meteor/meteor-packing.js';
import { chordOutsideView, trainOutsideView } from '../../site/meteor/meteor-culling.js';
import { displayMeteorFlux, promptDuration } from '../../site/meteor/meteor-light.js';
import { createMeteorTrain } from '../../site/meteor/meteor-train.js';
import { solveMeteorBatch } from '../../site/meteor/meteor-flight.js';
import { buildCountedMagnitudes } from '../../site/meteor/meteor-sampling.js';
import { flightStride, receiveMeteorBatch } from '../../site/meteor/meteor-batch.js';
import { rgba, endpointTexels } from '../../site/meteor/meteor-gpu-layout.js';
import { packedFlight, pointAtAltitude, trail } from './fixtures.mjs';

const grazing = simulateMeteor({
  radiant: direction(0, radians), entry: 35, magnitude: -4, maximumMass: 7.3, random: () => 0.45,
  point: pointAtAltitude(direction(Math.PI / 2, 60 * radians), 103, 0),
});
const grazingTrain = createMeteorTrain(grazing, { random: () => 0.1 });
assert(grazingTrain.track[1].depositedAt - grazingTrain.track[0].depositedAt > 0.3);
const batch = {
  radiant: direction(0, radians), entry: 71, maximumMass: 7.3, elevation: 0, showTrains: true,
  jobs: [{ time: 0.125, magnitude: -4, seed: 210,
    point: pointAtAltitude(direction(Math.PI / 2, 60 * radians), 97, 0) }],
};

const packet = solveMeteorBatch(batch);
assert(!('rejections' in packet), 'Successful batches have no diagnostic payload');
const packed = structuredClone(packet, { transfer: [packet.samples.buffer, packet.atlas.buffer] });
assert.equal(packet.samples.byteLength, 0);
assert.equal(packet.atlas.byteLength, 0);
assert.deepEqual(solveMeteorBatch(batch), packed, 'A seed reproduces the same transfer packet');

// Keep terminal failures distinct from successfully resampling a bright draw.
// This slow flight at seed 66 misses the peak-fit tolerance at magnitude 2.
{
  const slow = { radiant: [0, 0, 1], entry: 11, maximumMass: 7.3, showTrains: false };
  const job = { time: 1, point: [0, 0, 98], magnitude: -4, seed: 210 };
  const bright = { ...job, magnitude: -26.7 };
  const jobs = [bright, { ...job, point: [10000, 0, 98] }, { ...job, magnitude: 10 },
    { ...job, magnitude: 2, seed: 66 }, bright];
  const rejected = solveMeteorBatch({ ...slow, jobs });
  assert.deepEqual(rejected.rejections, { massLimit: 2, trajectory: 1, tooFewSamples: 1, peakFit: 1 });
  assert.equal(rejected.events.length + rejected.samples.length + rejected.atlas.length, 0);
  const mixed = solveMeteorBatch({ ...slow, jobs: [job, ...jobs, { ...job, time: 2 }] });
  const received = structuredClone(mixed, { transfer: [mixed.samples.buffer, mixed.atlas.buffer] });
  assert.deepEqual(received.rejections, rejected.rejections);
  assert.deepEqual(receiveMeteorBatch(received).map(event => event.time), [1, 2]);
  const limited = { ...slow, jobs: [bright], distribution: buildCountedMagnitudes(6.5, 1, -15) };
  const resampled = solveMeteorBatch(limited);
  assert.equal(resampled.events.length, 1);
  assert(!('rejections' in resampled));
  assert.deepEqual(solveMeteorBatch({ ...limited, maximumMass: 1e-5 }).rejections, { massLimit: 1 });
  assert.deepEqual(solveMeteorBatch({ ...limited, horizonZ: 1 }).rejections, { noPeak: 1 });
}

const [workerFlight] = receiveMeteorBatch(packed);
const { events: [brief, persistent] } = solveMeteorBatch({
  ...batch, stream: 'leonids', radiant: direction(0, 54 * radians),
  jobs: [-1, -8].map(magnitude => ({ time: 1, point: [0, 0, 99], seed: 1, magnitude })),
});
assert.equal(brief.train.persistent, false);
assert(!('emission' in brief.train),
  'A brief afterglow should only allocate its direct GPU record');
assert.equal(persistent.train.persistent, true);
assert.equal(persistent.train.atlasLength, persistent.train.times.length * endpointTexels * rgba,
  'A persistent train stores one compact record per endpoint');
assert.equal(workerFlight.time, batch.jobs[0].time);
assert.equal(workerFlight.meteor.dt, grazing.dt);
assert(workerFlight.meteor.sampleCount * workerFlight.meteor.dt > 2);
assert(workerFlight.meteor.samples instanceof Float64Array);
assert(workerFlight.meteor.atlas instanceof Float32Array);
assert.equal(workerFlight.meteor.samples.buffer, packed.samples.buffer);
assert.equal(workerFlight.meteor.atlas.buffer, packed.atlas.buffer);
if (workerFlight.train) {
  assert.equal(workerFlight.train.times.length, workerFlight.train.spanEnds.length + 1);
  assert.notEqual(workerFlight.train.atlas.buffer, packed.atlas.buffer,
    'A long-lived train does not retain the entire flight batch');
}
// A fade is a presentation choice. Even a window spanning both ends
// of this synthetic flash must leave received light and color unchanged.
const shortFlash = {
  dt: .01, sampleCount: 3, samples: new Float64Array([
    0, 0, 1, 4, 0xff4020, 12, 2, 1,
    0, 1, 1, 3, 0x40ff20, 1, 6, 2,
    0, 2, 1, 6, 0x2040ff, 2, 3, 18,
  ]),
  envelope: { duration: .02, onsetDuration: .01, endFadeDuration: .01 },
};
const flash = sampleFlight(shortFlash, .01, createFlightHead(), .02);
assert.deepEqual(flash.emission, [4, 4.25, 5.75]);
for (const age of [0, .005, .01, .0199]) {
  for (const dt of [0, 1/120, 1/60, 1/30]) {
    const visual = sampleFlight(shortFlash, age, createFlightHead(), dt);
    const raw = sampleFlight({ ...shortFlash, envelope: { duration: .02,
      onsetDuration: 0, endFadeDuration: 0 } }, age, createFlightHead(), dt);
    assert.equal(visual.receivedFlux, raw.receivedFlux);
    assert.deepEqual(visual.emission, raw.emission);
    assert.deepEqual(visual.receivedColor, raw.receivedColor);
    assert(visual.flux <= raw.flux);
    if (age === 0) assert(visual.flux < raw.flux);
  }
}
const flightHead = createFlightHead();
for (const age of [0, 0.008, promptDuration, 0.124999, 0.125, 0.125001, 0.45, 2.05]) {
  const { meteor } = workerFlight;
  const samples = Array.from({ length: meteor.sampleCount }, (_, i) => {
    const [x,y,z,received,rgb] = meteor.samples.subarray(i * flightStride, (i + 1) * flightStride);
    const flux = displayMeteorFlux(meteor.envelope, received, i * meteor.dt);
    const linear = [16, 8, 0].map(shift => ((rgb >> shift) & 255) ** 2);
    const gain = flux / dot(linear, [0.2126, 0.7152, 0.0722]);
    return { position: [x,y,z], received, flux, color: linear.map(channel => channel * gain) };
  });
  const index = age / meteor.dt;
  const lower = samples[Math.floor(index)];
  const upper = samples[Math.floor(index) + 1];
  const lerp = (a, b) => a + (b - a) * (index % 1);
  const reference = {
    position: lower.position.map((value, axis) => lerp(value, upper.position[axis])),
    flux: lerp(lower.flux, upper.flux),
    color: lower.color.map((value, channel) => Math.sqrt(lerp(value, upper.color[channel]))),
  };
  assert.equal(sampleFlight(meteor, age, flightHead), flightHead);
  assert(Math.abs(flightHead.receivedFlux - lerp(lower.received, upper.received)) < 1e-10);
  for (const key of ['position', 'flux']) assert.deepEqual(flightHead[key], reference[key]);
  const maximum = Math.max(...reference.color) || 1;
  assert(reference.color.every((value, channel) => Math.abs(value / maximum - flightHead.color[channel]) < 1e-10));
  const past = sampleFlight(meteor, Math.max(0, age - promptDuration), createFlightHead());
  assert.deepEqual(flightHead.exposureStart, past.position, 'Exposure follows flight time across solver boundaries');
  assert.deepEqual(flightHead.previous, lower.position, 'The wake still joins at the last complete sample');
}
const trackProjection = position => [500 - position[0], 50];
const screenStrokes = [];
const glareSpots = [];
const viewport = { width: 1000, height: 100, effects: {
  pointChroma: () => 0.42,
  stroke(...args) { screenStrokes.push(args); },
  glow(_x, _y, radius, _near, _far, intensity) { glareSpots.push({ radius, intensity }); },
} };
const fullyVisible = { referenceOffset: 0, offset: () => 0, pointGain: () => 1, response: () => 1 };
const packedGrazer = packedFlight(grazing);
for (const offset of [0.004, 0.021, 0.038, 0.055]) {
  const age = grazing.peakIndex * grazing.dt + offset;
  const head = sampleFlight(packedGrazer, age, createFlightHead());
  const screenX = trackProjection(head.position)[0];
  screenStrokes.length = 0;
  queueMeteorHeadEffects(packedGrazer, age, fullyVisible, trackProjection, viewport, head);
  assert.equal(screenStrokes.at(-1)[2], screenX, 'The GPU endcap reaches the interpolated head');
  const brightness = Math.log2(1 + 0.5 * (head.flux + head.previousFlux));
  const x = Math.min(1, brightness / 6.5);
  assert.equal(screenStrokes.at(-2)[7], 0.42);
  assert.equal(screenStrokes.at(-1)[4], screenStrokes.at(-2)[4]);
  assert(Math.abs(screenStrokes.at(-1)[7] - 0.42 * (1 - 0.96 * x*x * (3 - 2*x))) < 1e-12);
  const alpha = screenStrokes.at(-1)[5];
  const bright = glareSpots.at(-1);
  head.contrast = 0.5;
  queueMeteorHeadEffects(packedGrazer, age, fullyVisible, trackProjection, viewport, head);
  assert.equal(glareSpots.at(-1).intensity, bright.intensity / 2);
  assert.equal(screenStrokes.at(-1)[5], alpha / 2);
  head.contrast = 1;
  const queries = [];
  const partial = { ...fullyVisible, response(flux) {
    queries.push(flux);
    return 0.5;
  } };
  queueMeteorHeadEffects(packedGrazer, age, partial, trackProjection, viewport, head);
  assert.equal(queries[0], 0.5 * (head.flux + head.previousFlux));
  assert.equal(queries[1], head.flux, 'The glare uses instantaneous head flux');
  assert.equal(screenStrokes.at(-1)[5], alpha / 2);
  screenStrokes.length = 0;
  queueMeteorHeadEffects(packedGrazer, age, { ...fullyVisible, response: () => 0 }, trackProjection, viewport, head);
  assert.equal(screenStrokes.length, 0);
}
let lastGlare = { radius: 0, intensity: 0 };
const freshEndcaps = [1, 367, 831, 2934, 10000].map(flux => {
  const flight = packedFlight({ ...trail, samples: trail.samples.map(point => ({ ...point, flux })) });
  const age = (19.5 * flight.dt);
  screenStrokes.length = 0;
  glareSpots.length = 0;
  queueMeteorHeadEffects(flight, age, fullyVisible, p => p, viewport, sampleFlight(flight, age, createFlightHead()));
  assert.equal(glareSpots.length, flux === 1 ? 0 : 1);
  if (glareSpots.length) {
    const [{ radius, intensity }] = glareSpots;
    assert(radius > lastGlare.radius && intensity > lastGlare.intensity && intensity <= 1);
    lastGlare = { radius, intensity };
  }
  return screenStrokes.at(-1);
});
assert.equal(freshEndcaps[0][6], freshEndcaps.at(-1)[6], 'Fresh endcap width is independent of brightness');
assert(freshEndcaps.at(-1)[5] > freshEndcaps[0][5]);

// A chord can cross the field even with both ends outside it. A bright
// source just beyond the edge can also cast glare back into the frame.
const view = {
  rotation: [1, 0, 0, 0, 1, 0, 0, 0, -1], x: 1, y: 1, angularMargin: 0.00002,
};
function outside(a, b, pad) {
  const points = new Float64Array(2 * flightStride);
  points.set(a);
  points.set(b, flightStride);
  return chordOutsideView(points, 0, 1, view, 400, 800, pad);
}
assert(!outside([-200, 0, 100], [200, 0, 100], 0));
assert(outside([200, 0, 100], [230, 0, 100], 10));
assert(!outside([200, 0, 100], [230, 0, 100], 128));
assert(!outside([0, -160, 100], [0, 0, 100], 0));
assert(outside([0, -160, 100], [0, -200, 100], 0));

// A persistent train can drift into the view. Its visibility bound
// follows the wind even after the original geometry is off screen.
const drifting = trainBounds({ track: [0, 1].map(depositedAt => ({
  position: [140, depositedAt, 100], wind: [-0.1, 0, 0], perturbation: [0, 0, 0], depositedAt, initialSpread: 0.01, diffusion: 0.000012,
})) });
const camera = { ...view, maxPixelsPerRadian: 300 };
assert(trainOutsideView(drifting, 1, camera, 400, 800, 0.5));
assert(!trainOutsideView(drifting, 200, camera, 400, 800, 0.5));

// Packet offsets and train records are independent of batch partitioning.
const together = [-1, -8, 0].map((magnitude, i) => ({ time: i, point: [0, 0, 99], seed: 1, magnitude }));
for (const showTrains of [false, true]) {
  const request = { ...batch, stream: 'leonids', radiant: direction(0, 54 * radians), showTrains };
  const events = receiveMeteorBatch(solveMeteorBatch({ ...request, jobs: together }));
  assert.equal(events.length, together.length);
  for (const [i, event] of events.entries()) {
    const [solo] = receiveMeteorBatch(solveMeteorBatch({ ...request, jobs: [together[i]] }));
    assert.equal(event.time, i);
    assert.deepEqual(event.meteor.samples, solo.meteor.samples);
    assert.deepEqual(event.meteor.atlas, solo.meteor.atlas);
    assert.deepEqual(event.meteor.wakeEnds, solo.meteor.wakeEnds);
    assert.deepEqual(event.train?.atlas, solo.train?.atlas);
  }
}
