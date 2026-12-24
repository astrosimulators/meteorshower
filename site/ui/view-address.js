// SPDX-License-Identifier: AGPL-3.0-only
import { customId } from '../showers/shower-state.js';
import { createShowerDraft } from './shower-draft.js';
import { makeShowerLink, makeViewLink, readDestination } from './view-link.js';

const { page, reloadViewKey } = window.meteorStartup;
const publishInterval = 400;

export function createViewAddress(capture, presets) {
  const draft = createShowerDraft(presets);
  let nextPublish = 0;

  function snapshot(view) {
    const url = makeViewLink(page, view, presets);
    if (view.shower === customId) draft.remember(url.hash);
    return url.href;
  }

  // Local options such as diagnostics stay in this tab. All shared state is in the hash.
  const shareBase = new URL(page);
  shareBase.search = '';
  function shareLink(kind) {
    const view = capture();
    if (kind === 'shower') {
      if (view.shower !== customId) return makeShowerLink(shareBase, view).href;
      return makeViewLink(shareBase, { ...view, camera: null }, presets).href;
    }
    return makeViewLink(shareBase, view, presets).href;
  }

  function publish() {
    const view = capture();
    if (!view) return;
    nextPublish = performance.now() + publishInterval;
    const link = snapshot(view);
    if (link === window.location.href) return;
    try {
      window.history.replaceState(window.history.state, '', link);
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      // Safari may throttle History API calls while the view is changing.
    }
  }

  function saveForReload() {
    const address = window.location.href;
    const view = capture();
    if (!view) return;
    const link = snapshot(view);
    try {
      // A tab can be hidden several times before a reload. Returning to the
      // published view must invalidate any earlier, unpublished position.
      if (link === address) window.sessionStorage.removeItem(reloadViewKey);
      else window.sessionStorage.setItem(reloadViewKey, JSON.stringify({ address, snapshot: link }));
    } catch {
      // A reload uses the most recently published view if storage is denied.
    }
  }
  return {
    draft, snapshot, publish, saveForReload, shareLink,
    read: hash => readDestination(hash, presets),
    tick(timestamp) {
      if (timestamp >= nextPublish) publish();
    },
  };
}
