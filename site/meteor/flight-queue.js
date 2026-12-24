// SPDX-License-Identifier: AGPL-3.0-only
// Flights are independent. Playback and the train cache require chronological
// delivery, so completed batches wait for any earlier batches to finish.
const pressureSeconds = 0.035;
const spareSeconds = 20;
// Respond quickly with a small pool, reserving a core for rendering.
// Only use extra capacity after measuring sustained compute saturation.
const logicalCpus = navigator.hardwareConcurrency;
const maxWorkers = Math.min(6, logicalCpus);
const regularWorkers = Math.min(3, Math.max(1, logicalCpus - 1));
const saturationSeconds = 0.12;
const helperInterval = 0.06;
// Keep the service window well inside the 300 ms playback lead.
const maxBatchesPerWorker = 4;
const targetBatchMs = 48;
const initialBatch = 6;

export class FlightQueue {
  #workers = [];
  #waiting = [];
  #ordered = [];
  #lastBusy = 0;
  #peakWorkers = 0;
  #helperFailures = 0;
  #retryAt = 0;
  #nextHelper = 0;
  #jobMs = 0;
  #frameMs = 0;
  #saturatedSince = Infinity;
  #solveMs = 0;
  #batchMs = 0;
  #completed = 0;
  #batches = 0;
  #url;
  #onError;
  #onBatch;
  pending = 0;
  ready = false;

  constructor({ workerUrl, onReady, onError, onBatch }) {
    this.#url = workerUrl;
    this.#onError = onError;
    this.#onBatch = onBatch;
    this.#start(onReady);
  }

  get size() { return this.#workers.length; }

  // Keep slow integrations short enough to share between workers and
  // stay inside the playback lead. Fast streams amortize message costs.
  get batchSize() {
    return this.#jobMs > 0 ? Math.max(4, Math.min(48, Math.floor(targetBatchMs / this.#jobMs))) : initialBatch;
  }

  report() {
    const count = this.#workers.filter(slot => slot.ready).length;
    return `Flight solver: ${count} worker${count === 1 ? '' : 's'} ready · ${this.#peakWorkers} peak`
      + ` · ${this.#waiting.length} batches waiting · ${logicalCpus} logical CPUs reported`
      + (this.#completed ? ` · ${(this.#solveMs / this.#completed).toFixed(2)} ms/job`
        + ` · ${(this.#solveMs / this.#batches).toFixed(1)} ms solve / ${(this.#batchMs / this.#batches).toFixed(1)} ms round trip per batch` : '');
  }

  #resumeHelpers = () => {
    this.#helperFailures = 0;
    globalThis.removeEventListener?.('online', this.#resumeHelpers);
  };

  #deferHelper() {
    // One further probe under sustained demand. A permanently unavailable
    // helper must never create a loop of worker launches.
    this.#helperFailures++;
    globalThis.addEventListener?.('online', this.#resumeHelpers);
    this.#retryAt = performance.now() + 1000;
  }

  #start(onReady) {
    let worker;
    try {
      worker = new Worker(this.#url, { type: 'module', name: 'meteor-flights-' + this.size });
    } catch (error) {
      if (onReady) throw error;
      // Browsers can refuse further workers even after a successful boot.
      this.#deferHelper();
      return;
    }
    const slot = { worker, ready: false, tasks: [] };
    this.#workers.push(slot);
    const abandon = () => {
      clearTimeout(slot.timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      this.#workers.pop(); // Only the last slot can be starting.
      this.#deferHelper();
    };
    if (!onReady) slot.timer = setTimeout(abandon, 15_000);
    worker.onmessage = ({ data }) => {
      if (data.ready) {
        clearTimeout(slot.timer);
        if (this.#helperFailures) this.#resumeHelpers();
        slot.ready = true;
        this.#peakWorkers = Math.max(this.#peakWorkers, this.size);
        this.ready = true;
        onReady?.();
      } else {
        const task = slot.tasks.shift();
        if (task.cancelled) this.pending -= task.count;
        else {
          // Adapt to changes in flight cost or device speed. Exclude
          // message delivery and main-thread waits from this estimate.
          const jobMs = data.workMs / task.count;
          this.#jobMs = this.#jobMs ? this.#jobMs * 0.9 + jobMs * 0.1 : jobMs;
          this.#solveMs += data.workMs;
          this.#batchMs += performance.now() - task.sent;
          this.#completed += task.count;
          this.#batches++;
          task.result = data.result;
          while (this.#ordered[0]?.result) {
            const first = this.#ordered.shift();
            this.pending -= first.count;
            this.#onBatch(first.result);
          }
        }
      }
      this.#dispatch();
    };
    worker.onerror = worker.onmessageerror = event => {
      // No work is dispatched before the helper handshake.
      if (!onReady && !slot.ready) {
        event.preventDefault();
        abandon();
        return;
      }
      this.#onError(Error(event.message || 'Meteor flight worker failed'));
    };
  }

  // Route by estimated work, since a partial batch may contain a
  // single job. Keep workers fed across frame gaps while retaining room
  // for load balancing. Never dispatch behind an invalidated task.
  #dispatch() {
    // Cover two frames of message jitter, including a reply just after
    // the main thread started drawing. Keep normal cadence at depth two.
    const prefetch = Math.max(1, Math.ceil(2 * this.#frameMs / targetBatchMs));
    const depth = Math.min(maxBatchesPerWorker, 1 + prefetch);
    while (this.#waiting.length) {
      let best, minimum = Infinity;
      for (const slot of this.#workers) {
        if (!slot.ready || slot.tasks.length >= depth || slot.tasks[0]?.cancelled) continue;
        let jobs = 0;
        for (const task of slot.tasks) jobs += task.count;
        if (jobs < minimum) {
          best = slot;
          minimum = jobs;
          if (!jobs) break;
        }
      }
      if (!best) return;
      const task = this.#waiting.shift();
      task.sent = performance.now();
      best.tasks.push(task);
      best.worker.postMessage(task.batch);
      task.batch = null;
    }
  }

  submit(config, jobs, time) {
    const task = { batch: { ...config, jobs }, time, count: jobs.length, result: null, cancelled: false };
    this.pending += task.count;
    this.#ordered.push(task);
    this.#waiting.push(task);
    this.#dispatch();
  }

  update(time, rate, frameMs) {
    if (frameMs > 0) this.#frameMs += (Math.min(frameMs, targetBatchMs * 2) - this.#frameMs) * 0.15;
    // Include prefetched work in scaling decisions. Otherwise a second
    // batch in transit could hide sustained pressure or retire a busy helper.
    let oldest = this.#waiting[0]?.time ?? Infinity;
    for (const slot of this.#workers) {
      const next = slot.tasks[1];
      if (next && !next.cancelled) oldest = Math.min(oldest, next.time);
    }
    // Seconds of solver work per second of playback. A single long
    // frame can make the queue old without actually saturating the CPU.
    const demand = rate * this.#jobMs / 1000;
    const delayed = time - oldest >= pressureSeconds;
    if (delayed && demand > this.size) this.#saturatedSince = Math.min(this.#saturatedSince, time);
    else this.#saturatedSince = Infinity;
    const saturated = time - this.#saturatedSince >= saturationSeconds;
    if (delayed && this.size < maxWorkers && time >= this.#nextHelper
        && this.#helperFailures < 2 && (!this.#helperFailures || performance.now() >= this.#retryAt)
        && (this.size < regularWorkers || saturated)
        && this.#workers.every(slot => slot.ready)) {
      this.#start();
      this.#nextHelper = time + helperInterval;
      this.#saturatedSince = Infinity;
      this.#lastBusy = time;
    }
    // Prefetch can keep a worker's second slot busy even after the
    // arrival rate falls. Require spare compute and a drained backlog.
    if (delayed || demand > this.size - 1 || this.size === 1) this.#lastBusy = time;
    else if (time - this.#lastBusy >= spareSeconds) {
      const last = this.#workers.at(-1);
      if (last.ready && !last.tasks.length) {
        this.#workers.pop().worker.terminate();
        this.#lastBusy = time;
      }
    }
  }

  cancel() {
    // Keep every dispatched task counted until its worker acknowledges it.
    const count = this.#ordered.reduce((sum, task) => sum + task.count, 0);
    this.#ordered.length = this.#waiting.length = 0;
    this.#peakWorkers = this.#workers.filter(slot => slot.ready).length;
    this.pending = 0;
    this.#frameMs = this.#jobMs = this.#solveMs = this.#batchMs = this.#completed = this.#batches = 0;
    this.#saturatedSince = Infinity;
    this.#nextHelper = 0;
    for (const { tasks } of this.#workers) {
      for (const task of tasks) {
        task.cancelled = true;
        this.pending += task.count;
      }
    }
    return count;
  }

  stop() {
    this.#resumeHelpers();
    this.cancel();
    for (const { worker, timer } of this.#workers) {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    }
    this.#workers.length = 0;
    this.pending = 0;
    this.ready = false;
  }
}
