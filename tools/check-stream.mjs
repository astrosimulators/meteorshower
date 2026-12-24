// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { FlightQueue } from '../site/meteor/flight-queue.js';
import { TrainHistory } from '../site/meteor/train-history.js';
import { MeteorSimulation } from '../site/meteor/meteor-simulation.js';
import { advanceArrivals, buildCountedMagnitudes, buildMeteorField, exponentialInterval } from '../site/meteor/meteor-sampling.js';
import { createShowerState, resolveShower } from '../site/showers/shower-state.js';
import { isAnnual } from '../site/showers/annual.js';
import { makeViewLink, readViewLink } from '../site/ui/view-link.js';
import { defaultViewLayers, defaultViewSelects } from '../site/view-settings.js';

const shower = createShowerState();
shower.select('leonids-2001');
shower.edit('r', 1.5);
assert(shower.modified);
const snapshot = {
  shower: shower.id, parameters: shower.parameters, utc: new Date('2001-11-18T18:16:00Z'),
  location: { latitude: 26.5, longitude: 128, elevation: 0 },
  camera: { az: 42.1, alt: 50.2, roll: 0, fov: 126.5 },
  running: false, selects: defaultViewSelects, layers: defaultViewLayers,
};
const href = 'https://example.org/meteor/';
const url = makeViewLink(href, snapshot, shower.presets);
const restored = readViewLink(url.hash, shower.presets);
assert.deepEqual(restored.parameters, { zhr: shower.current.zhr, r: 1.5 });
assert.deepEqual(restored.camera, snapshot.camera);
assert.equal(makeViewLink(href, restored, shower.presets).href, url.href);
assert.deepEqual(readViewLink(url.hash + '&peak=2&timing=peak', shower.presets), restored);
// Clamp zoom on both input and output. Preserve pointing and all shower data.
for (const [fov, expected] of [[-10, 45], [0, 45], [44.999999, 45], [45, 45],
  [45.000001, 45.000001], [184.999999, 184.999999], [185, 185], [185.000001, 185], [360, 185]]) {
  const fields = new URLSearchParams(url.hash.slice(1));
  fields.set('fov', fov);
  const camera = { ...snapshot.camera, fov: expected };
  assert.deepEqual(readViewLink('#' + fields, shower.presets), { ...restored, camera });
  const written = makeViewLink(href, { ...snapshot, camera: { ...camera, fov } }, shower.presets);
  assert.equal(new URLSearchParams(written.hash.slice(1)).get('fov'), String(expected));
}
for (const [key, value] of [['fov', null], ['fov', ''], ['fov', '1e999'], ['fov', '45deg'],
  ['az', 361], ['alt', -91], ['roll', 181], ['lat', -91]]) {
  const fields = new URLSearchParams(url.hash.slice(1));
  if (value === null) fields.delete(key);
  else fields.set(key, value);
  assert.equal(readViewLink('#' + fields, shower.presets), null, key);
}
const fractional = new URLSearchParams(url.hash.slice(1));
fractional.set('zhr', '12.5');
assert.equal(readViewLink('#' + fractional, shower.presets), null, 'Shared ZHR must satisfy the editor step');
for (const id of Object.keys(shower.presets)) {
  const year = isAnnual(id) ? snapshot.utc.getUTCFullYear() : undefined;
  const preset = resolveShower(id, shower.presets, { year });
  function restore(edits) {
    const view = { ...snapshot, shower: id, parameters: { ...preset, ...edits } };
    if (isAnnual(id)) view.year = year;
    const link = makeViewLink(href, view, shower.presets);
    assert(!new URLSearchParams(link.hash.slice(1)).has('speed'), id);
    if (isAnnual(id)) {
      assert.equal(readViewLink(link.hash + '&year=2002', shower.presets), null);
      assert.equal(readViewLink(link.hash.replace('&year=2001', ''), shower.presets), null);
    }
    return readViewLink(link.hash + '&speed=13', shower.presets);
  }
  for (const parameters of [
    { zhr: preset.zhr, r: preset.r },
    { zhr: preset.zhr, r: 3.125 },
    { zhr: 0, r: preset.r },
    { zhr: 0, r: 1.5 },
    { zhr: 200000, r: 4 },
    { zhr: 1234, r: 2.735 },
  ]) {
    const view = restore(parameters);
    assert.deepEqual(view.parameters, parameters, id);
    shower.select(id, view.parameters, view);
    assert.equal(shower.current.speed, preset.speed);
    for (const [key, value] of Object.entries(parameters)) {
      assert.equal(shower.isModified(key), value !== preset[key], id + ' ' + key);
    }
    assert.equal(shower.modified, Object.entries(parameters).some(([key, value]) => value !== preset[key]), id);
  }
  for (const edits of [{ zhr: -1 }, { zhr: 200001 }, { r: 1.49 }, { r: 4.01 }]) {
    assert.equal(restore(edits), null, id);
  }
}

// Round-trip a real sky selection, with exact parameters and J2000 coordinates.
const custom = createShowerState();
const selection = { radiant: { ra: 113.54, dec: 26.79 }, utc: snapshot.utc };
custom.select('custom', {}, selection);
custom.edit('speed', 46.375);
assert(!custom.modified && custom.changed);
assert(!custom.isModified('speed') && !custom.isModified('zhr', 0));
const customLink = makeViewLink(href, { ...snapshot, ...selection, shower: custom.id,
  parameters: custom.parameters }, custom.presets);
const customView = readViewLink(customLink.hash, custom.presets);
assert.deepEqual(customView.radiant, selection.radiant);
const zoomed = new URLSearchParams(customLink.hash.slice(1));
zoomed.set('fov', '2');
assert.deepEqual(readViewLink('#' + zoomed, custom.presets),
  { ...customView, camera: { ...customView.camera, fov: 45 } });
assert.equal(customView.parameters.speed, 46.375);
custom.select('perseids');
custom.select(customView.shower, customView.parameters, customView);
assert.equal(custom.current.speed, 46.375);
assert(!custom.modified && custom.changed);
for (const [key, value] of [['speed', null], ['speed', '71'], ['radiant-ra', '360'], ['radiant-dec', null],
  ['radiant-dec', '-91'], ['utc', '9999-12-31T23:59:59.999Z'], ['sky-clock', 'running']]) {
  const fields = new URLSearchParams(customLink.hash.slice(1));
  if (value === null) fields.delete(key);
  else fields.set(key, value);
  assert.equal(readViewLink('#' + fields, custom.presets), null, key);
}
assert.deepEqual(readViewLink(url.hash + '&arrival-pace=20', shower.presets), restored);
shower.select('perseids');
shower.select(restored.shower);
assert(!shower.modified);

// Exercise block boundaries, simultaneous arrivals and expiry out of order.
// The stream stays chronological even as the camera leaves a cached view.
const history = new TrainHistory();
let expectedTrains = [];
for (let epoch = 0; epoch < 12; epoch++) {
  for (let i = 0; i < 167; i++) {
    const train = { birth: epoch + Math.floor(i / 4) / 64, end: (1 + i % 19) / 4, persistent: i % 3 !== 0 };
    history.add(train);
    expectedTrains.push(train);
  }
  const live = train => epoch + 1 - train.birth < train.end;
  const removed = [];
  history.expire(epoch + 1, train => removed.push(train));
  assert.deepEqual(removed, expectedTrains.filter(train => !live(train) && train.persistent));
  expectedTrains = expectedTrains.filter(live);
  assert.equal(history.length, expectedTrains.length);
  assert.equal(history.persistent, expectedTrains.filter(train => train.persistent).length);
  for (const cutoff of [-Infinity, epoch - 2.5, epoch, Infinity]) {
    const actual = [];
    history.after(cutoff, train => actual.push(train));
    assert.deepEqual(actual, expectedTrains.filter(train => train.birth > cutoff));
  }
}
history.clear();
assert.equal(history.length + history.persistent, 0);
history.after(-Infinity, () => assert.fail('Reset must release every train'));

const oldRandom = Math.random;
let seed = 123;
Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32;
const workers = [];
class StalledWorker {
  constructor() { workers.push(this); }
  ready() { this.onmessage({ data: { ready: true } }); }
  batches = [];
  postMessage(message) { this.batches.push(structuredClone(message)); }
  terminate() { this.terminated = true; }
  complete(jobMs = 0.5) {
    const { jobs } = this.batches.shift();
    assert(this.batches.length <= 3, 'Bound work prefetched behind the current solve');
    const result = { events: [], sequence: jobs[0].time, rejections: { massLimit: jobs.length } };
    this.onmessage({ data: { workMs: jobMs * jobs.length, result } });
  }
}
globalThis.Worker = StalledWorker;
const view = {
  rate: 1100, radiantAzimuth: 0,
  field: buildMeteorField(0, 1, Math.PI / 4),
  flight: { distribution: buildCountedMagnitudes(6.5, 1, -17) },
};
let ready = false;
const sim = new MeteorSimulation({
  engine: { HEAPF64: new Float64Array(8), _prototype_set_meteor_lights() {} },
  scene: { residentCount: 0, report: () => '' },
  workerUrl: '', onReady() { ready = true; }, onLimit() {}, onError(error) { throw error; },
});
const [worker] = workers;
const rejectionLine = () => sim.report().find(line => line.startsWith('Flight rejections:'));
try {
  assert.equal(sim.advance(175, 175, view), false);
  assert.equal(worker.batches.length, 0, 'The simulation waits for the worker handshake');
  worker.ready();
  assert(ready);
  assert.equal(sim.advance(175, 350, view), false);
  assert(worker.batches.length > 0, 'A foreground stall still schedules arrivals');
  const beforePause = sim.time;
  const beforeBatches = worker.batches.length;
  sim.advance(1400, 1575, view);
  assert.equal(sim.time, beforePause);
  assert.equal(worker.batches.length, beforeBatches);
  assert.match(sim.report().join('\n'), /1 suspension gaps/);

  assert.equal(rejectionLine(), 'Flight rejections: 0');
  let completed = 0;
  while (worker.batches.length) {
    completed += worker.batches[0].jobs.length;
    worker.complete();
  }
  assert(completed > 0);
  const counted = `Flight rejections: ${completed} (${completed} mass limit)`;
  assert.equal(rejectionLine(), counted);
  assert.match(sim.report().join('\n'), /· 0 capacity drops/);

  // Produce a partial batch before activity stops, shorter than the 32ms batching window.
  sim.advance(12, 1587, view);
  assert.equal(worker.batches.length, 0);
  sim.advance(12, 1599, { ...view, rate: 0 });
  assert.equal(worker.batches.length, 1, 'Already sampled arrivals must still reach the worker');
  assert(worker.batches[0].jobs.length > 0);
  let time = 1599;
  for (let turn = 0; turn < 12; turn++) {
    sim.clearPending();
    for (let frame = 0; frame < 10; frame++) {
      time += 16.7;
      assert.equal(typeof sim.advance(16.7, time, view), 'boolean');
    }
  }
  // Unsent work can be discarded instantly. Dispatched jobs count
  // against capacity after invalidation, including across repeated edits.
  const queued = worker.batches.reduce((sum, batch) => sum + batch.jobs.length, 0);
  assert(queued > 0 && queued <= Math.ceil(view.rate * 0.8));
  sim.clearPending();
  assert.match(sim.report().join('\n'), new RegExp(`Pending jobs: ${queued} \\|`));
  while (worker.batches.length) worker.complete();
  assert.match(sim.report().join('\n'), /Pending jobs: 0 \| Ready: 0/);
  assert.equal(rejectionLine(), counted, 'Invalidated replies cannot add rejections');
  let limited = false;
  for (let i = 0; i < 90; i++) {
    time += 16.7;
    if (sim.advance(16.7, time, view)) limited = true;
  }
  assert(limited, 'A genuinely stalled solver must still signal overload');
  assert.match(sim.report().join('\n'), /· [1-9]\d* capacity drops/);
  assert.equal(rejectionLine(), counted, 'Overload cannot add rejections');
  sim.reset();
  while (worker.batches.length) worker.complete();
  assert.equal(rejectionLine(), 'Flight rejections: 0', 'A new stream ignores replies from before reset');
  sim.stop();
  assert(workers.every(w => w.terminated));
} finally {
  Math.random = oldRandom;
}

// Exercise the same scheduler with a slow first flight and reordered replies.
workers.length = 0;
let launches = 0;
const delivered = [];
const queue = new FlightQueue({
  workerUrl: '', onReady() { launches++; }, onError(error) { throw error; },
  onBatch(result) { delivered.push(result.sequence); },
});
const submit = time => queue.submit({}, [{ time }], time);
workers[0].ready();
const parallel = navigator.hardwareConcurrency >= 3;
for (let i = 0; i < 4; i++) submit(i);
assert.equal(workers[0].batches.length, 2);
queue.update(3.1, 0);
assert.equal(queue.size, parallel ? 2 : 1);
if (parallel) {
  workers[1].ready();
  workers[1].complete(8);
  workers[1].complete(8);
  assert.deepEqual(delivered, []);
  assert.equal(queue.pending, 4);
  assert.equal(queue.batchSize, 6, 'Slow solves should be shared in smaller batches');
}
while (workers[0].batches.length) workers[0].complete();
assert.deepEqual(delivered, [0, 1, 2, 3]);
assert.equal(queue.pending, 0);
assert.equal(launches, 1, 'A helper must never retrigger startup');

for (let i = 4; i < 10; i++) submit(i);
if (parallel) workers[1].complete();
assert.equal(queue.cancel(), 6, 'Include completed but unreleased and unsent jobs');
assert.equal(queue.cancel(), 0);
submit(10);
for (const w of workers) while (w.batches.length) w.complete();
assert.deepEqual(delivered, [0, 1, 2, 3, 10]);
assert.equal(queue.batchSize, 48, 'Old timings should not affect the new shower');
queue.update(40, 0);
assert.equal(queue.size, 1, 'Idle helpers retire');
if (parallel) {
  submit(41);
  submit(42);
  queue.update(42.1, 0);
  const helper = workers.at(-1);
  helper.onerror({ preventDefault() { this.prevented = true; } });
  assert(helper.terminated);
  queue.update(43, 0);
  assert.equal(queue.size, 1);
  const now = performance.now;
  try {
    performance.now = () => now.call(performance) + 2000;
    queue.update(45, 0);
    assert.equal(queue.size, 2, 'Sustained demand probes a failed helper after cooldown');
    workers.at(-1).ready();
    assert.equal(launches, 1);
  } finally {
    performance.now = now;
  }
  while (workers[0].batches.length) workers[0].complete();
  assert.deepEqual(delivered, [0, 1, 2, 3, 10, 41, 42]);
}
queue.stop();
assert(workers.every(w => w.terminated));

// Replay measured phone costs with a virtual clock. A busy main thread
// only collects replies once per frame, even when workers finish early.
function replay(rate, jobMs, fps, expectedWorkers, jitter = false) {
  let seed = 2017;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const duration = () => jobMs * (jitter ? 0.5 + random() : 1);
  workers.length = 0;
  let now = 0;
  globalThis.Worker = class extends StalledWorker {
    start = now + (workers.length === 1 ? 0 : 60);
    available = this.start;
    postMessage(batch) {
      super.postMessage(batch);
      // Prefetched work can begin before the main thread reads the reply.
      const work = batch.jobs.reduce(sum => sum + duration(), 0);
      this.available = Math.max(this.available, now) + work;
      const queued = this.batches.at(-1);
      queued.finished = this.available;
      queued.ms = work / batch.jobs.length;
    }
    poll() {
      if (now >= this.start) {
        this.start = Infinity;
        this.ready();
      }
      while (this.batches[0]?.finished <= now) this.complete(this.batches[0].ms);
    }
  };
  const order = [];
  const pool = new FlightQueue({
    workerUrl: '', onReady() {}, onError(error) { throw error; },
    onBatch(result) { order.push(result.sequence); },
  });
  const expected = [];
  const step = 1000 / fps;
  let issued = 0, maxPending = 0;
  let next = exponentialInterval(random);
  for (let frame = 0; frame < fps * 20; frame++) {
    const interval = step * (jitter ? 0.75 + 0.50 * random() : 1);
    now += interval;
    for (const w of workers) w.poll();
    let due = Math.floor(now * rate / 1000);
    if (jitter) {
      const arrivals = advanceArrivals(next, rate, interval / 1000, Infinity, random);
      next = arrivals.next;
      due = issued + arrivals.offsets.length;
    }
    while (issued < due) {
      const count = Math.min(due - issued, pool.batchSize);
      expected.push(issued);
      pool.submit({}, Array.from({ length: count }, () => ({ time: issued++ })), now / 1000);
    }
    pool.update(now / 1000, rate, interval);
    maxPending = Math.max(maxPending, pool.pending);
  }
  assert.equal(workers.length, expectedWorkers);
  assert(maxPending < Math.ceil(rate * 0.8), 'No queue overflow');
  if (!jitter) assert(pool.pending < rate * 0.3, 'Drain backlog within the playback lead');
  for (let i = 0; i < 60 && pool.pending; i++) {
    now += step;
    for (const w of workers) w.poll();
  }
  assert.equal(pool.pending, 0);
  assert.deepEqual(order, expected);
  for (let i = 1; i < expectedWorkers; i++) pool.update(now / 1000 + i * 21, 0, step);
  assert.equal(pool.size, 1, 'Release helpers after the storm');
  pool.stop();
  globalThis.Worker = StalledWorker;
  assert(workers.every(w => w.terminated));
}
if (navigator.hardwareConcurrency >= 4) {
  replay(294.8, 9, 37.5, 3);
  replay(301.1, 12.48, 30, 4);
  replay(301.1, 12.48, 15.3, 4);
  replay(301.1, 12.48, 15.3, 4, true);
}
console.log('View round-trip, stalls, suspension, worker ordering, invalidation and backpressure passed.');
