// SPDX-License-Identifier: AGPL-3.0-only
import { bindDialog } from './dialogs.js';
import { defaultViewLayers, defaultViewSelects } from '../view-settings.js';

export function setupSkyBadges({ byId, local, onConstellations, onLight }) {
  const settings = byId('open-sky-controls');
  const constellation = byId('constellation-badge');
  const light = byId('light-pollution-badge');
  const confirmLines = byId('sky-reset');
  const adjustLight = byId('light-pollution');
  const resetLight = byId('reset-bortle');
  const defaultBortle = defaultViewSelects.bortle;
  const defaultConstellations = defaultViewLayers.constellations;

  bindDialog(constellation, confirmLines);
  byId('confirm-sky-reset').addEventListener('click', () => {
    confirmLines.close();
    onConstellations(defaultConstellations);
    settings.focus({ preventScroll: true });
  });

  bindDialog(light, adjustLight, {
    initialFocus: byId('quick-bortle-range'),
    afterClose() {
      // Reaching dark sky hides the badge. Return focus to its Settings entry point.
      if (light.hidden && !settings.closest('.stage').querySelector('dialog[open]')) {
        settings.focus({ preventScroll: true });
      }
    },
  });
  resetLight.addEventListener('click', () => {
    onLight(defaultBortle);
    adjustLight.close();
  });

  return {
    update({ constellations, bortle }, bortleLabel) {
      constellation.hidden = constellations === defaultConstellations;
      light.hidden = bortle === defaultBortle;
      const label = local(`Light pollution · ${bortleLabel}`, `光污染 · ${bortleLabel}`);
      light.setAttribute('aria-label', label);
      light.title = label;
      resetLight.textContent = local(`Reset to Bortle ${defaultBortle}`, `恢复波特尔 ${defaultBortle} 级`);
      resetLight.disabled = light.hidden;
    },
  };
}
