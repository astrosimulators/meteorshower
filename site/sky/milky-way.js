// SPDX-License-Identifier: AGPL-3.0-only
import { readAsset, siteResource } from '../resources.js';
import { decodeGalaxy } from './galaxy-mesh.js';
import { createGalaxy } from './galaxy.js';

// The diffuse renderer is a build choice. Shared views only specify
// diffuse, contours or off, independent of the installed renderer.
export const preferredRenderer = 'gaia'; // 'gaia' or 'atlas'

export function createMilkyWay(assets) {
  let mode;
  let source = preferredRenderer;
  let catalog;
  let request;

  function apply(layer) {
    const contours = mode === 'contours';
    const atlas = contours || (mode === 'diffuse' && source === 'atlas');
    const useCatalog = mode === 'diffuse' && !!catalog;
    layer.show_contours = contours;
    layer.use_catalog = useCatalog;
    layer.visible = atlas || useCatalog;
  }

  async function prepare(engine) {
    const controller = new AbortController();
    request = controller;
    try {
      const data = await readAsset(siteResource('skydata/galaxy.bin'), controller.signal);
      if (!data) throw Error('Milky Way model unavailable');
      if (!request) return;
      catalog = createGalaxy(engine, decodeGalaxy(data));
    } catch (error) {
      if (!request || engine.glContext.isContextLost()) return;
      // Stay on the local dithered atlas for this session. Changing showers
      // or restoring a link must not repeat failed downloads or shader builds.
      source = 'atlas';
      console.warn('Using the dithered Milky Way atlas.', error);
    } finally {
      request = undefined;
    }
    // A link may have changed the requested mode while the data was in flight.
    apply(engine.core.milkyway);
  }

  const layer = {
    setMode(engine, next) {
      if (mode !== next) {
        if (next === 'contours') assets.retry('milkyway-contours');
        if (next === 'diffuse' && source === 'atlas') assets.retry('milkyway');
      }
      mode = next;
      if (mode === 'diffuse' && source === 'gaia' && !catalog && !request) {
        void prepare(engine);
      }
      apply(engine.core.milkyway);
    },
    get loading() { return !!request; },
    get description() {
      if (mode !== 'diffuse') return mode;
      if (source === 'gaia') return catalog ? 'Gaia + Hipparcos' : 'Loading Gaia + Hipparcos';
      return preferredRenderer === 'atlas' ? 'Dithered atlas' : 'Dithered atlas (fallback)';
    },
    draw(pointer, sx, sy, exposure, refraction, elevation, reference, chroma) {
      catalog.draw(pointer, sx, sy, exposure * layer.catalogBrightness, refraction, elevation, reference, chroma);
    },
    dispose() {
      request?.abort();
      request = undefined;
      catalog?.dispose();
    },
  };
  return layer;
}
