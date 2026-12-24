// SPDX-License-Identifier: AGPL-3.0-only
import { siteResource } from '../resources.js';

// Each credit covers a single tile from dispatch through GPU submission.
// Transfer buffers back to the decoder to keep memory flat during a switch.
const capacity = 3;

export function createPanoramaDecoder(onDecoded, onFailure) {
  const pending = [];
  const ready = [];
  const pool = [];
  let worker;
  let watchdog;
  let idleTimer;

  function stopWorker() {
    clearTimeout(watchdog);
    clearTimeout(idleTimer);
    idleTimer = undefined;
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    }
    worker = undefined;
    pool.length = 0;
  }

  function fail() {
    // Only in-flight transfers lose their detached input buffers.
    const lost = pending.splice(0);
    stopWorker();
    onFailure(lost);
  }

  function watch() {
    clearTimeout(watchdog);
    if (pending.length) watchdog = setTimeout(fail, 15_000);
  }

  function start() {
    worker = new Worker(siteResource('sky/panorama-worker.js'), { type: 'module', name: 'panoramas' });
    worker.onerror = worker.onmessageerror = event => {
      event.preventDefault();
      fail();
    };
    // One synchronous decoder in a dedicated worker preserves dispatch order.
    worker.onmessage = ({ data }) => {
      if (data?.failed) return fail();
      const tile = pending.shift();
      watch();
      ready.push({ tile, pixels: data });
      onDecoded();
    };
  }

  return {
    warm() {
      if (!worker) {
        try { start(); } catch { fail(); }
      }
    },
    get available() { return pending.length + ready.length < capacity; },
    get busy() { return pending.length + ready.length > 0; },
    releaseWhenIdle() {
      if (worker && !idleTimer && !pending.length && !ready.length) idleTimer = setTimeout(stopWorker, 400);
    },
    submit(tile) {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      try {
        pending.push(tile);
        if (!worker) start();
        const recycled = pool.pop();
        const encoded = tile.encoded;
        tile.encoded = null;
        if (pending.length === 1) watch();
        worker.postMessage({ encoded, recycled }, recycled ? [encoded, recycled.buffer] : [encoded]);
      } catch {
        fail();
      }
    },
    drain(upload, limit, budget) {
      if (!ready.length) return;
      const end = performance.now() + budget;
      while (ready.length && limit-- > 0) {
        const { tile, pixels } = ready.shift();
        upload(tile, pixels);
        if (pixels) pool.push(pixels);
        if (performance.now() >= end) break;
      }
    },
    close() {
      stopWorker();
      pending.length = ready.length = 0;
    },
  };
}
