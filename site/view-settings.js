// SPDX-License-Identifier: AGPL-3.0-only
// Shared by session creation, controls and the view-link codec.
// Short-side field of view in degrees, independent of orientation.
export const viewFov = Object.freeze({ min: 45, initial: 120, max: 185 });

// The first option is the default. Layer entries pair URL keys with defaults.
export const bortleLevels = Array.from({ length: 9 }, (_, i) => String(i + 1));
export const viewSelects = {
  bortle: bortleLevels,
  'limiting-magnitude': ['auto', '6.5', '6', '5.5', '5', '4'],
  'milky-way': ['diffuse', 'contours', 'off'],
  panorama: ['high-tatras', 'guereins', 'atlantic-cliffs'],
};
export const layerFields = {
  'show-radiant': ['radiant-marker', true],
  constellations: ['constellations', false],
  'show-trains': ['trains', true],
  scintillation: ['twinkle', true],
};
export const defaultViewSelects = Object.fromEntries(Object.entries(viewSelects)
  .map(([id, [initial]]) => [id, initial]));
export const defaultViewLayers = Object.fromEntries(Object.entries(layerFields)
  .map(([id, [, initial]]) => [id, initial]));
