// SPDX-License-Identifier: AGPL-3.0-only
import { customId } from '../showers/shower-state.js';
import { readViewLink } from './view-link.js';

const key = 'meteor-custom-shower';

// A draft is a validated view, separate from the open tab's URL. A shared
// view can be explored without taking ownership of the saved shower.
export function createShowerDraft(presets, host = window) {
  let stored;
  let saved;
  let owned = false;
  let persistent = true;

  function refresh() {
    if (!persistent) return;
    try {
      const hash = host.localStorage.getItem(key);
      if (hash === stored) return;
      stored = hash;
      saved = hash && readViewLink(hash, presets)?.shower === customId ? hash : null;
      owned = false;
    } catch {
      // Storage can be unavailable. Resume still works within this tab.
      persistent = false;
    }
  }

  return {
    get exists() { refresh(); return Boolean(saved); },
    get owned() { return owned; },
    open(hash) {
      refresh();
      owned = Boolean(saved) && hash === saved;
    },
    claim() {
      refresh();
      owned = true;
    },
    resume() {
      refresh();
      if (!saved) return null;
      owned = true;
      return readViewLink(saved, presets);
    },
    remember(hash) {
      if (!owned || hash === saved) return;
      // Recheck only on a changed view. A newer save or deletion in
      // another tab releases this tab, even during pagehide.
      refresh();
      if (!owned) return;
      saved = hash;
      if (!persistent) return;
      try {
        host.localStorage.setItem(key, hash);
        stored = hash;
      } catch {
        persistent = false;
      }
    },
  };
}
