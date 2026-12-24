// SPDX-License-Identifier: AGPL-3.0-only
import { readAsset, recovery, siteResource } from '../resources.js';
import { viewSelects } from '../view-settings.js';
import { createPanoramaDecoder } from './panorama-decoder.js';

const faceCount = 12;
const atlas = faceCount;
const tileBytes = 512 * 512 * 4;
const overviewWait = 850;
// Leave room for the preview, coverage and the first simulation worker.
const detailTransfers = 4;

function landscape(id) {
  const base = 'skydata/landscapes/' + id + '/';
  const scene = {
    id, coverageUrl: siteResource(base + 'coverage.bin'),
    overviewUrl: siteResource(base + 'Norder0/Allsky.webp'),
    handle: 0, faces: 0, preview: false, transfers: 0,
  };
  scene.tiles = Array.from({ length: faceCount + 1 }, (_, slot) => ({
    scene, slot, state: 'idle', url: siteResource(base + (slot === atlas ? 'surface.webp' : 'Norder0/Dir0/Npix' + slot + '.webp')),
  }));
  return scene;
}

function complete(scene) {
  return hasFaces(scene) && scene.tiles[atlas].state === 'ready';
}

function finished(scene) {
  return scene.tiles.every(t => t.state === 'ready' || t.state === 'missing');
}

// The optional surface atlas affects lighting, never horizon coverage.
function hasFaces(scene) {
  return scene.faces === faceCount;
}

// The requested panorama may change while a worker reply is in transit.
// A reply always belongs to its original texture set. Only the frame hook
// can publish a complete set, before the engine samples the terrain mask.
export function createPanoramas(initial, onResolved, onDetailChange) {
  const scenes = viewSelects.panorama.map(landscape);
  const lifetime = new AbortController();
  let target, current, deadline, idleAfter;
  let engine, create, staging = 0;
  let preparing = false;
  let settled = false;
  let prefetches = 0;
  let decoderFailed = false;
  let degraded = false;
  const repair = recovery(retry);

  const decoder = createPanoramaDecoder(() => {
    // Before first presentation there is no interactive frame to interrupt.
    // Reuse each buffer immediately, even on a throttled animation clock.
    if (current || !engine) return;
    decoder.drain(upload, 1, 1);
    dispatch(target);
  }, lost => {
    for (const tile of lost) tile.state = tile.encoded ? 'encoded' : 'missing';
    decoderFailed = true;
    settled = false;
    if (!complete(target)) repair.schedule();
  });

  function retry() {
    if (lifetime.signal.aborted) return;
    decoderFailed = false;
    settled = false;
    for (const tile of target.tiles) {
      if (tile.state === 'missing') tile.state = 'idle';
    }
    requestDetails(target);
  }

  async function fetchTile(tile, priority) {
    const { scene } = tile;
    tile.state = 'loading';
    scene.transfers++;
    if (priority === 'low') prefetches++;
    const data = await readAsset(tile.url, lifetime.signal, { priority, retry: tile.attempted });
    if (lifetime.signal.aborted) return;
    tile.attempted = true;
    scene.transfers--;
    if (priority === 'low') prefetches--;
    tile.state = data ? 'encoded' : 'missing';
    tile.encoded = data;
    if (scene === target) requestDetails(scene);
  }

  function dispatch(scene) {
    for (const tile of scene.tiles) {
      if (decoderFailed || !decoder.available) break;
      if (tile.state !== 'encoded') continue;
      tile.state = 'decoding';
      decoder.submit(tile);
    }
  }

  function requestDetails(scene) {
    if (decoderFailed) return;
    for (const tile of scene.tiles) {
      if (scene.transfers >= detailTransfers) break;
      if (tile.state === 'idle') void fetchTile(tile, 'auto');
    }
    dispatch(scene);
  }

  // Load the small geometry table alongside the selected photograph.
  // Pending alternatives never gate the first view.
  function loadCoverage(scene, priority) {
    if (scene.covered || scene.coverage || scene.coverageBytes) return;
    if (priority === 'low' && scene.coverageBytes === null) return;
    const options = { priority, retry: scene.coverageBytes === null };
    scene.coverage = readAsset(scene.coverageUrl, lifetime.signal, options).then(bytes => {
      scene.coverage = null;
      scene.coverageBytes = bytes;
    });
  }

  function select(id) {
    const next = scenes.find(scene => scene.id === id);
    if (!next) throw Error('Unknown panorama ' + id);
    if (target === next) return;
    repair.reset();
    target = next;
    degraded = false;
    settled = false;
    deadline = undefined;
    loadCoverage(next, 'high');
    if (complete(next)) {
      decoderFailed = false;
      return;
    }
    if (!hasFaces(next) && !next.overview && !next.preview && !next.previewBytes) {
      const options = { priority: 'high', retry: next.previewBytes === null };
      next.overview = readAsset(next.overviewUrl, lifetime.signal, options).then(bytes => {
        next.overview = null;
        if (!hasFaces(next)) next.previewBytes = bytes;
      });
    }
    retry();
  }

  function copy(scene, bytes) {
    if (!scene.handle) scene.handle = create(scene.id);
    if (!staging) staging = engine._malloc(tileBytes);
    if (!staging || !scene.handle) throw Error('Cannot allocate terrain');
    new Uint8Array(engine.HEAPF64.buffer, staging, bytes.byteLength).set(bytes);
  }

  function upload(tile, pixels) {
    const { scene, slot } = tile;
    if (pixels) {
      copy(scene, pixels);
      if (engine._prototype_upload_landscape(scene.handle, slot, staging, pixels.byteLength)) {
        tile.state = 'ready';
        if (slot !== atlas) scene.faces++;
        if (hasFaces(scene)) scene.previewBytes = null;
        return;
      }
    }
    tile.state = 'missing';
  }

  function installCoverage(scene) {
    if (scene.covered) return true;
    const data = scene.coverageBytes;
    scene.coverageBytes = null;
    if (!data || data.byteLength > tileBytes) return false;
    copy(scene, new Uint8Array(data));
    scene.covered = engine._prototype_landscape_coverage(scene.handle, staging, data.byteLength);
    return scene.covered;
  }

  function rejectSelection() {
    if (!current) throw Error('Cannot load the panorama');
    select(current.id);
    onResolved(current.id);
  }

  function activate(now) {
    // A slow engine download must not consume the preview allowance.
    deadline ??= now + overviewWait;
    if (target.coverage) return;
    if (!installCoverage(target)) return rejectSelection();
    if (!decoderFailed && !finished(target) && now < deadline) return;
    if (target.previewBytes) {
      const bytes = new Uint8Array(target.previewBytes);
      target.previewBytes = null;
      if (bytes.byteLength <= tileBytes) {
        copy(target, bytes);
        target.preview = !!engine._prototype_landscape_overview(target.handle, staging, bytes.byteLength);
      }
    }
    if ((hasFaces(target) || target.preview) && engine._prototype_show_landscape(target.handle)) {
      current = target;
      idleAfter = preparing ? 0 : now + 700;
      onResolved(current.id);
    } else if (!target.overview && (decoderFailed || finished(target))) {
      rejectSelection();
    }
  }

  function background(now, spare) {
    if (navigator.connection?.saveData || navigator.deviceMemory <= 2) return true;
    // Prefetch compressed data only until the user visits the panorama choices.
    for (const scene of scenes) {
      if (scene === target || finished(scene)) continue;
      if (!spare || now < idleAfter) return false;
      const tile = scene.tiles.find(t => t.state === 'idle');
      if (tile && prefetches < 3) void fetchTile(tile, 'low');
      if (preparing) {
        loadCoverage(scene, 'low');
        dispatch(scene);
      }
      if (tile || preparing) return false;
    }
    return true;
  }

  select(initial);
  decoder.warm();
  return {
    select,
    get degraded() { return degraded; },
    retry() {
      if (target !== current || !degraded) return;
      repair.resume();
    },
    report() {
      if (!current) return 'Terrain: loading';
      const surface = current.tiles[atlas].state;
      return 'Terrain: ' + current.faces + '/' + faceCount + ' faces · surface ' + surface
        + (degraded ? ' · retry available' : '');
    },
    get visible() { return current?.id; },
    prepare() {
      preparing = true;
      idleAfter = 0;
      settled = false;
    },
    attach(module) {
      engine = module;
      create = engine.cwrap('prototype_create_landscape', 'number', ['string']);
    },
    frame(now, spare) {
      if (settled) return;
      const selected = target !== current;
      decoder.drain(upload, selected ? 3 : 1, current ? 1 : 3);
      dispatch(target);
      if (selected) activate(now);
      if (!current || current !== target) return;
      const full = complete(current);
      const stalled = !full && (decoderFailed || finished(current));
      if (full && !decoderFailed && repair.active) repair.reset();
      if (stalled) repair.schedule();
      const failed = stalled && repair.exhausted;
      if (failed !== degraded) {
        degraded = failed;
        onDetailChange();
      }
      if (!decoder.busy && (full || stalled)) {
        // Timers and selection changes wake the frame hook. No polling
        // while offline, after permanent failure or when fully cached.
        const idle = stalled || decoderFailed || background(now, spare);
        settled = idle && !decoder.busy;
        if (staging) engine._free(staging);
        staging = 0;
      }
      decoder.releaseWhenIdle();
    },
    dispose() {
      lifetime.abort();
      repair.reset();
      decoder.close();
      for (const scene of scenes) {
        if (scene.handle) engine._prototype_delete_landscape(scene.handle);
        scene.coverageBytes = null;
        for (const tile of scene.tiles) tile.encoded = null;
      }
      if (staging) engine._free(staging);
    },
  };
}
