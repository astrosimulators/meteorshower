// SPDX-License-Identifier: AGPL-3.0-only
import { advanceArrivals, countedMagnitude, exponentialInterval, meteorFieldTarget } from './meteor-sampling.js';
import { fluxIlluminance } from '../sky/photometry.js';
import { TrainHistory } from './train-history.js';
import { FlightQueue } from './flight-queue.js';
import { receiveMeteorBatch } from './meteor-batch.js';
import { glareThreshold, wakeDuration } from './meteor-light.js';
import { createFlightHead, sampleFlight } from './flight-exposure.js';

// meteor_light_record_t in prototype.c. The last three doubles carry the
// shared point response back from native rendering. Storage spans a frame.
const responseOffset = 19;
const lightStride = responseOffset + 3;
const lookahead = 0.30;
const batchInterval = 0.032;
const overloadNoticeMs = 650;
export const suspendedGapMs = 1000;
const storedJobsPerSecond = 0.8;

const rejectionLabels = {
  trajectory: 'no incoming path',
  noPeak: 'no peak flux',
  massLimit: 'mass limit',
  tooFewSamples: 'insufficient samples',
  peakFit: 'peak outside tolerance',
};

function rejectionReport(counts) {
  const reasons = Object.entries(counts);
  const total = reasons.reduce((sum, [, count]) => sum + count, 0);
  const details = reasons.map(([reason, count]) => `${count} ${rejectionLabels[reason]}`);
  return `Flight rejections: ${total}` + (total ? ` (${details.join(' · ')})` : '');
}

export class MeteorSimulation {
  time = 0;
  active = [];
  trains = new TrainHistory();
  #queue;
  #jobs = [];
  #ready = [];
  #jobConfig;
  #lastBatch = 0;
  #scheduled = 0;
  #solved = 0;
  #rejections = {};
  #played = 0;
  #late = 0;
  #drops = 0;
  #cappedBursts = 0;
  #cancelled = 0;
  #pauses = 0;
  #nextArrival = exponentialInterval();
  #flying = 0;
  #flightLimitedUntil = 0;
  #headCount = 0;
  #frameMs = 0;
  #lightPointer = 0;
  #lightCapacity = 0;
  #nextSweep = 0;
  #lastBirth = -Infinity;

  constructor({ engine, workerUrl, scene, onLimit, onReady, onError }) {
    this.engine = engine;
    this.scene = scene;
    this.onLimit = onLimit;
    this.#queue = new FlightQueue({
      workerUrl, onReady, onError,
      onBatch: result => {
        this.#solved += result.events.length;
        if (result.rejections) {
          for (const [reason, count] of Object.entries(result.rejections)) {
            this.#rejections[reason] = (this.#rejections[reason] ?? 0) + count;
          }
        }
        this.#ready.push(...receiveMeteorBatch(result));
      },
    });
  }

  clearPending() {
    this.#cancelled += this.#queue.cancel() + this.#jobs.length + this.#ready.length;
    this.#jobs.length = 0;
    this.#ready.length = 0;
    this.#jobConfig = undefined;
  }

  stop() {
    this.clearPending();
    this.#queue.stop();
    if (this.#headCount) this.clearLighting();
    if (this.#lightPointer) this.engine._free(this.#lightPointer);
    this.#lightPointer = this.#lightCapacity = 0;
  }

  clearLighting() {
    this.engine._prototype_set_meteor_lights(this.#lightPointer, 0);
    this.#headCount = 0;
  }

  reset() {
    this.clearPending();
    this.active.length = 0;
    this.trains.clear();
    this.#flying = 0;
    this.#lastBirth = -Infinity;
    this.#nextArrival = exponentialInterval();
    this.#scheduled = this.#solved = this.#played = this.#late = this.#drops = this.#cappedBursts = this.#cancelled = this.#pauses = 0;
    this.#rejections = {};
    this.clearLighting();
    this.#nextSweep = this.time;
    this.#flightLimitedUntil = 0;
  }

  report() {
    return [
      `Active flights and wakes: ${this.active.length} | Flying heads: ${this.#flying}`,
      `Trains: ${this.trains.length} (${this.trains.persistent} persistent, ${this.scene.residentCount} GPU-resident) | Pending jobs: ${this.#queue.pending + this.#jobs.length} | Ready: ${this.#ready.length}`,
      this.#queue.report(),
      `Event stream: ${this.#scheduled} scheduled · ${this.#solved} solved · ${this.#played} played · ${this.#late} late · ${this.#drops} capacity drops`,
      rejectionReport(this.#rejections),
      `Stream interruptions: ${this.#cancelled} invalidated jobs and events · ${this.#pauses} suspension gaps · ${this.#cappedBursts} truncated arrival intervals`,
      this.scene.report(),
    ];
  }

  #limit(reason, value, cap, timestamp) {
    this.onLimit(reason, 'scheduling', value, cap, { timestamp, frameMs: this.#frameMs });
    this.#flightLimitedUntil = timestamp + overloadNoticeMs;
  }

  #expire() {
    this.#flying = 0;
    let keep = 0;
    for (const item of this.active) {
      item.age = this.time - item.birth;
      if (item.age < item.flightEnd) this.#flying++;
      if (item.age < item.end) this.active[keep++] = item;
    }
    this.active.length = keep;
    if (this.time < this.#nextSweep) return;
    this.#nextSweep = this.time + 0.125;
    this.trains.expire(this.time, this.scene.removeTrain);
  }

  #submit() {
    if (!this.#jobs.length) return;
    this.#queue.submit(this.#jobConfig, this.#jobs, this.time);
    this.#jobs = [];
    this.#lastBatch = this.time;
  }

  #schedule(dt, timestamp, viewing) {
    if (!this.#queue.ready || !viewing) return;
    // A running clock can cross into zero activity between batches. Flush
    // jobs already sampled rather than replaying them when the rate recovers.
    if (viewing.rate <= 0) {
      this.#submit();
      return;
    }
    // Derive the queue from stream time. At low rates keep an allowance for
    // bursts, and at high rates bound the worker's latency and memory.
    const arrivalCap = Math.max(128, Math.ceil(viewing.rate * dt * 3));
    const { offsets, next, limited } = advanceArrivals(this.#nextArrival, viewing.rate, dt, arrivalCap);
    this.#nextArrival = next;
    if (limited) {
      this.#cappedBursts++;
      this.#limit('Arrival burst', offsets.length, arrivalCap, timestamp);
    }
    if (this.#jobConfig !== viewing.flight) {
      this.#submit();
      this.#jobConfig = viewing.flight;
    }
    const start = this.time - dt + lookahead;
    const queueLimit = Math.min(16384, Math.max(128, Math.ceil(viewing.rate * storedJobsPerSecond)));
    const maximumBatch = this.#queue.batchSize;
    for (const offset of offsets) {
      const magnitude = countedMagnitude(viewing.flight.distribution);
      if (magnitude === null) continue;
      const queued = this.#queue.pending + this.#jobs.length;
      if (queued >= queueLimit) {
        this.#drops++;
        this.#limit('Flight job queue', queued, queueLimit, timestamp);
        continue;
      }
      const point = meteorFieldTarget(viewing.field, Math.random(), Math.random(), viewing.radiantAzimuth);
      this.#jobs.push({ time: start + offset, magnitude, point, seed: Math.floor(Math.random() * 0x100000000) });
      this.#scheduled++;
      if (this.#jobs.length >= maximumBatch) this.#submit();
    }
    if (this.time - this.#lastBatch >= batchInterval) this.#submit();
  }

  #play(dt) {
    let keep = 0;
    for (const event of this.#ready) {
      if (event.time > this.time) {
        this.#ready[keep++] = event;
        continue;
      }
      // Keep the event clock independent of frame cadence and visibility.
      const lateness = this.time - event.time;
      const birth = Math.max(this.#lastBirth, this.time - Math.min(dt, lateness));
      const age = this.time - birth;
      this.#lastBirth = birth;
      this.#played++;
      if (lateness > dt + 0.001) this.#late++;
      const { meteor, train } = event;
      const flightEnd = (meteor.sampleCount - 1) * meteor.dt;
      const head = createFlightHead();
      this.active.push({ meteor, birth, age, head, flightEnd, end: flightEnd + wakeDuration(meteor) });
      this.#flying++;
      if (!train) continue;
      train.birth = birth;
      this.trains.add(train);
    }
    this.#ready.length = keep;
  }

  advance(frameMs, timestamp, viewing) {
    this.#frameMs = frameMs;
    // The app resets frame timing on visibility transitions. A longer gap
    // also pauses the stream when a sleeping foreground device misses that event.
    const paused = frameMs >= suspendedGapMs;
    if (paused) this.#pauses++;
    const dt = paused ? 0 : Math.max(0, frameMs / 1000);
    this.time += dt;
    this.#expire();
    if (!paused) this.#schedule(dt, timestamp, viewing);
    this.#queue.update(this.time, viewing?.rate ?? 0, dt * 1000);
    this.#play(dt);
    this.#updateHeads(dt);
    return timestamp < this.#flightLimitedUntil;
  }

  #updateHeads(dt) {
    if (this.#flying > this.#lightCapacity) {
      const capacity = Math.max(128, this.#lightCapacity * 2, this.#flying);
      const pointer = this.engine._malloc(capacity * lightStride * Float64Array.BYTES_PER_ELEMENT);
      if (!pointer) throw Error('Cannot allocate meteor light stream');
      if (this.#lightPointer) this.engine._free(this.#lightPointer);
      this.#lightPointer = pointer;
      this.#lightCapacity = capacity;
    }
    const { HEAPF64 } = this.engine;
    let offset = this.#lightPointer / Float64Array.BYTES_PER_ELEMENT;
    let count = 0;
    for (const item of this.active) {
      const head = sampleFlight(item.meteor, item.age, item.head, dt);
      item.headVisible = Boolean(head);
      if (!head) continue;
      head.responseIndex = 0;
      // Direct extinction can suppress the beam while the air still
      // receives light. The native limb check owns Earth occultation.
      if (head.receivedFlux <= 0 && !head.emission.some(value => value > 0)) continue;
      // Write the small JS vectors directly into the shared Wasm buffer.
      HEAPF64[offset] = head.position[0];
      HEAPF64[offset + 1] = head.position[1];
      HEAPF64[offset + 2] = head.position[2];
      HEAPF64[offset + 3] = head.flux;
      HEAPF64[offset + 4] = fluxIlluminance(head.receivedFlux);
      HEAPF64[offset + 5] = head.color[0];
      HEAPF64[offset + 6] = head.color[1];
      HEAPF64[offset + 7] = head.color[2];
      HEAPF64[offset + 8] = head.exposureStart[0];
      HEAPF64[offset + 9] = head.exposureStart[1];
      HEAPF64[offset + 10] = head.exposureStart[2];
      HEAPF64[offset + 11] = head.interval;
      HEAPF64[offset + 12] = head.receivedColor[0];
      HEAPF64[offset + 13] = head.receivedColor[1];
      HEAPF64[offset + 14] = head.receivedColor[2];
      HEAPF64[offset + 15] = head.flux > glareThreshold;
      for (let c = 0; c < 3; c++) HEAPF64[offset + 16 + c] = fluxIlluminance(head.emission[c]);
      head.responseIndex = offset + responseOffset;
      offset += lightStride;
      count++;
    }
    if ((count || this.#headCount) && !this.engine._prototype_set_meteor_lights(this.#lightPointer, count))
      throw Error('Cannot grow meteor lighting workspace');
    this.#headCount = count;
  }
}
