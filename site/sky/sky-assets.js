// SPDX-License-Identifier: AGPL-3.0-only
import { readAsset, recovery, siteResource } from '../resources.js';

// One slot per native resource. Successful installs are immutable. Network
// completion alone says nothing about whether the renderer can use a file.
export function createSkyAssets() {
  const lifetime = new AbortController();
  const slots = new Map();
  const font = document.getElementById('sky-font');
  let engine;
  let pending = 0;

  function request(path, group, install, { keep = false, integrity, missing } = {}) {
    const existing = slots.get(path);
    if (existing) {
      if (existing.state === 'missing') existing.retries.resume();
      return;
    }
    const slot = { group, state: 'idle', retries: recovery(load) };
    slots.set(path, slot);

    async function load() {
      const retry = slot.state === 'missing';
      if ((!retry && slot.state !== 'idle') || lifetime.signal.aborted) return;
      slot.state = 'pending';
      pending++;
      const bytes = await readAsset(siteResource(path), lifetime.signal, { retry, integrity });
      pending--;
      if (lifetime.signal.aborted) return;
      let installed = false;
      if (bytes?.byteLength) {
        const ptr = engine._malloc(bytes.byteLength);
        if (ptr) {
          try {
            new Uint8Array(engine.HEAPF64.buffer, ptr, bytes.byteLength).set(new Uint8Array(bytes));
            installed = install(ptr, bytes.byteLength);
          } finally {
            if (!installed || !keep) engine._free(ptr);
          }
        }
      }
      if (installed) {
        slot.state = 'ready';
        slot.retries.reset();
      } else {
        slot.state = 'missing';
        missing?.();
        slot.retries.schedule();
      }
    }
    void load();
  }

  return {
    attach(module) {
      engine = module;
      request('skydata/skycultures/western/index.json', 'Guides', engine._prototype_install_guides);
    },
    loadFont() {
      request(font.dataset.path, 'Chinese labels', engine._prototype_install_label_font,
        { keep: true, integrity: font.content });
    },
    get loading() { return pending > 0; },
    get fontReady() {
      return slots.get(font.dataset.path)?.state === 'ready';
    },
    requestSurvey(handle, name, index) {
      const overview = index === 12;
      const tile = overview ? 'Allsky' : 'Dir0/Npix' + index;
      const install = (ptr, size) => engine._prototype_install_survey(handle, index, ptr, size);
      request('skydata/surveys/' + name + '/Norder0/' + tile + '.webp', name, install, {
        missing: overview ? () => install(0, 0) : undefined,
      });
    },
    retry(group) {
      for (const slot of slots.values()) {
        if (slot.group !== group || slot.state !== 'missing') continue;
        slot.retries.resume();
      }
    },
    report() {
      const groups = new Map();
      for (const { group, state } of slots.values()) {
        if (!groups.has(group)) groups.set(group, { ready: 0, pending: 0, missing: 0 });
        groups.get(group)[state]++;
      }
      return Array.from(groups, ([name, { ready, pending, missing }]) =>
        name + ' ' + ready + '/' + (ready + pending + missing) + (missing ? ' (' + missing + ' missing)' : ''));
    },
    dispose() {
      lifetime.abort();
      for (const slot of slots.values()) slot.retries.reset();
      slots.clear();
    },
  };
}
