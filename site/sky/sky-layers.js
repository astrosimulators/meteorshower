// SPDX-License-Identifier: AGPL-3.0-only
import { createSkyAssets } from './sky-assets.js';
import { createMilkyWay } from './milky-way.js';
import { createPanoramas } from './panoramas.js';
import { chineseConstellations } from './constellation-names.js';

export function createSkyLayers(useChinese, initialPanorama, onTerrainResolved, onDetailChange) {
  const terrain = createPanoramas(initialPanorama, onTerrainResolved, onDetailChange);
  let rendererReady = false;
  let labelsEnabled = false;
  const assets = createSkyAssets();

  function loadFont() {
    // The engine creates its font renderer during the first frame.
    if (rendererReady && labelsEnabled && useChinese()) {
      assets.loadFont();
    }
  }

  return {
    assets,
    frameReady() {
      if (rendererReady) return;
      rendererReady = true;
      loadFont();
    },
    translate(domain, text) {
      if (domain === 'skyculture' && useChinese() && assets.fontReady &&
          Object.hasOwn(chineseConstellations, text)) return chineseConstellations[text];
      return text;
    },
    constellations(engine, enabled) {
      const layer = engine.core.constellations;
      if (enabled && !labelsEnabled) assets.retry('Guides');
      layer.lines_visible = layer.labels_visible = labelsEnabled = enabled;
      loadFont();
    },
    milkyWay: createMilkyWay(assets),
    terrain,
  };
}
