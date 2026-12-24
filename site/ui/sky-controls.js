// SPDX-License-Identifier: AGPL-3.0-only
import { recovery, siteResource } from '../resources.js';
import { bindToolbarPopup } from './dialogs.js';
import { createPendingButton } from './pending-feedback.js';
import { setupSkyBadges } from './sky-badges.js';
import { bortleLevels } from '../view-settings.js';

// Both surfaces edit the same session value, including during a drag.
function setupLightControls(byId, local, onLight) {
  const controls = ['bortle', 'quick-bortle'].map(id => {
    const range = byId(id + '-range');
    range.min = bortleLevels[0];
    range.max = bortleLevels.at(-1);
    range.addEventListener('input', () => onLight(range.value));
    return { range, output: byId(id + '-value') };
  });
  return {
    update(level) {
      const label = local(`Bortle ${level}`, `波特尔 ${level} 级`);
      for (const { range, output } of controls) {
        range.value = level;
        range.setAttribute('aria-valuetext', label);
        output.value = label;
      }
      return label;
    },
    setEnabled(enabled) {
      for (const { range } of controls) range.disabled = !enabled;
    },
  };
}

// Show progress only while changing scenes. Missing detail gets a manual
// retry hint after automatic repairs have been exhausted.
function setupPanoramaControls(container, onPanorama) {
  const options = [...container.querySelectorAll('button[data-panorama]')];
  const setPending = createPendingButton();
  const thumbnails = options.map(option => {
    const image = option.querySelector('img');
    const url = siteResource('skydata/landscapes/' + option.dataset.panorama + '/preview.webp');
    const retries = recovery(load);
    function load() {
      if (!image.hasAttribute('src')) image.src = url;
    }
    image.onload = retries.reset;
    image.onerror = () => {
      image.removeAttribute('src');
      retries.schedule();
    };
    return { load, stop: retries.reset };
  });

  container.addEventListener('click', event => {
    const option = event.target.closest('button[data-panorama]');
    if (option) onPanorama(option.dataset.panorama);
  });

  return {
    loadPreviews() {
      for (const thumbnail of thumbnails) thumbnail.load();
    },
    update(requested, visible) {
      const selected = options.find(option => option.dataset.panorama === requested);
      for (const option of options) option.setAttribute('aria-pressed', option === selected);
      setPending(visible && visible !== requested ? selected : undefined);
    },
    setEnabled(enabled) {
      if (!enabled) {
        setPending();
        for (const thumbnail of thumbnails) thumbnail.stop();
      }
      for (const option of options) option.disabled = !enabled;
    },
  };
}

export function setupSkyControls({ byId, local, preparePanoramas, onConstellations, onLight, onPanorama, onLanguage }) {
  const trigger = byId('open-sky-controls');
  const dialog = byId('sky-controls');
  const constellation = byId('toggle-constellations');
  const light = setupLightControls(byId, local, onLight);
  const panoramas = setupPanoramaControls(byId('ground-panorama-options'), onPanorama);
  const panoramaError = byId('panorama-error');
  const panoramaRetry = byId('panorama-retry');
  let degraded = false;
  const languages = byId('language-options');
  const languageOptions = languages.querySelectorAll('button[data-language]');
  const badges = setupSkyBadges({ byId, local, onConstellations, onLight });

  bindToolbarPopup(trigger, dialog, () => {
    panoramaError.hidden = true;
    panoramaRetry.hidden = !degraded;
    preparePanoramas();
    panoramas.loadPreviews();
  });

  constellation.addEventListener('click', () => onConstellations(constellation.getAttribute('aria-checked') !== 'true'));
  languages.addEventListener('click', event => {
    const option = event.target.closest('button[data-language]');
    if (option) onLanguage(option.dataset.language);
  });

  return {
    updatePanorama(requested, visible, needsRetry) {
      degraded = needsRetry;
      panoramaError.hidden = true;
      panoramaRetry.hidden = !degraded;
      panoramas.update(requested, visible);
    },
    showPanoramaError() {
      if (!dialog.open) return false;
      panoramaRetry.hidden = true;
      panoramaError.hidden = false;
      return true;
    },
    update({ constellations, bortle }) {
      constellation.setAttribute('aria-checked', constellations);
      const bortleLabel = light.update(bortle);
      badges.update({ constellations, bortle }, bortleLabel);
    },
    updateLanguage(language) {
      for (const option of languageOptions) option.setAttribute('aria-pressed', option.dataset.language === language);
    },
    setEnabled(enabled) {
      trigger.disabled = !enabled;
      light.setEnabled(enabled);
      panoramas.setEnabled(enabled);
      for (const control of [constellation, ...languageOptions]) control.disabled = !enabled;
    },
  };
}
