// SPDX-License-Identifier: AGPL-3.0-only
import { clamp } from '../math.js';
import { viewFov, viewSelects, layerFields } from '../view-settings.js';
import { validViewTime } from '../sky/observing-date.js';
import { isAnnual, validYear } from '../showers/annual.js';
import { customId, parameterKeys, resolveShower, validParameter } from '../showers/shower-state.js';

const cameraFields = {
  az: ['az', 0, 360],
  alt: ['alt', -90, 90],
  fov: ['fov', viewFov.min, viewFov.max, clamp],
  roll: ['roll', -180, 180],
};
const locationFields = {
  latitude: ['lat', -90, 90],
  longitude: ['lon', -180, 180],
  elevation: ['elevation', 0, 9000],
};

function readNumber(raw) {
  if (raw === null || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/.test(raw)) return NaN;
  return Number(raw);
}

// Only zoom can be adjusted without losing the observation. Invalid
// coordinates must still reject the view instead of moving the observer.
function fieldValue(value, [, min, max, normalize]) {
  return normalize ? normalize(value, min, max) : value;
}

function readNumbers(params, fields, defaults = {}) {
  const numbers = {};
  for (const [key, field] of Object.entries(fields)) {
    const [name, min, max] = field;
    const raw = params.get(name) ?? defaults[key]?.toString() ?? null;
    const number = readNumber(raw);
    if (!Number.isFinite(number)) return null;
    const value = fieldValue(number, field);
    if (value < min || value > max) return null;
    numbers[key] = value;
  }
  return numbers;
}

function readReturn(params) {
  const shower = params.get('shower');
  if (!shower || new Set(params.keys()).size !== params.size) return null;
  if (!params.has('year')) return { shower };
  const year = params.get('year');
  if (!isAnnual(shower) || !/^\d{4}$/.test(year) || !validYear(+year)) return null;
  return { shower, year: +year };
}

function readObservation(params, selection, presets) {
  const { shower, year } = selection;
  // Only bare shower links can request the next return. A shared view
  // stays on its explicit year even across a calendar boundary.
  if (isAnnual(shower) && year === undefined) return null;
  const custom = shower === customId;
  // Restoring always uses the supplied coordinates. This flag only governs
  // subsequent map interactions, even after comparing years on the timeline.
  const follow = params.get('follow');
  if (follow !== null && (custom || follow !== 'peaks')) return null;
  const utc = new Date(params.get('utc') ?? '');
  if (!Number.isFinite(utc.getTime()) || utc.toISOString() !== params.get('utc')) return null;
  const camera = readNumbers(params, cameraFields, { roll: 0 });
  const location = readNumbers(params, locationFields);
  const auto = custom && params.get('framing') === 'auto';
  if ((!auto && !camera) || !location || !validViewTime(utc.getTime())) return null;
  const radiant = custom && { ra: readNumber(params.get('radiant-ra')), dec: readNumber(params.get('radiant-dec')) };
  const model = resolveShower(shower, presets, { radiant, utc, year });
  if (!model) return null;
  const parameters = {};
  for (const key of Object.keys(model.limits)) {
    const value = readNumber(params.get(key));
    if (!validParameter(model, key, value)) return null;
    parameters[key] = value;
  }
  const placeId = params.get('place');
  if (/^[1-9]\d{0,9}$/.test(placeId)) location.placeId = Number(placeId);

  const selects = {};
  for (const [id, allowed] of Object.entries(viewSelects)) {
    const value = params.get(id) ?? allowed[0];
    if (!allowed.includes(value)) return null;
    selects[id] = value;
  }
  const layers = {};
  for (const [id, [name, initial]] of Object.entries(layerFields)) {
    const value = params.get(name);
    if (value !== null && value !== 'on' && value !== 'off') return null;
    layers[id] = value === null ? initial : value === 'on';
  }
  const clock = params.get('sky-clock') ?? 'paused';
  if (clock !== 'paused' && clock !== 'running') return null;
  if (custom && clock !== 'paused') return null;
  const held = params.get('held')?.split(',') ?? [];
  if (new Set(held).size !== held.length || held.some(key =>
    !model.year || !Object.hasOwn(parameters, key) || parameters[key] !== model[key])) return null;
  return { ...selection, ...(held.length && { held }), ...(follow && { followsPeaks: true }),
    utc, camera: auto ? null : camera, location, parameters, selects, layers,
    running: clock === 'running', ...(custom && { radiant }) };
}

const maxHashLength = 2048;

// Leave ordinary anchors alone. Reject a damaged observation as a whole
// so it cannot silently open the default view of a different return.
export function readDestination(hash, presets) {
  const params = new URLSearchParams(hash.slice(1, maxHashLength + 1));
  if (!params.has('shower')) return null;
  if (hash.length > maxHashLength) return { invalid: true };
  const selection = readReturn(params);
  if (!selection) return { invalid: true };
  if (params.size === Object.keys(selection).length && Object.hasOwn(presets, selection.shower)) {
    return { ...selection, hash };
  }
  const view = readObservation(params, selection, presets);
  return view ? { ...selection, view, hash } : { invalid: true };
}

// Saved drafts require a complete observation.
export function readViewLink(hash, presets) {
  return readDestination(hash, presets)?.view ?? null;
}

function showerParams({ shower, year }) {
  const params = new URLSearchParams({ shower });
  if (year !== undefined) params.set('year', year);
  return params;
}

export function makeShowerLink(href, view) {
  const url = new URL(href);
  url.hash = showerParams(view).toString();
  return url;
}

export function makeViewLink(href, view, presets) {
  const url = new URL(href);
  const params = showerParams(view);
  params.set('utc', view.utc.toISOString());
  if (view.followsPeaks) params.set('follow', 'peaks');
  if (view.held?.length) params.set('held', view.held.join(','));
  const custom = view.shower === customId;
  if (custom) {
    params.set('radiant-ra', view.radiant.ra);
    params.set('radiant-dec', view.radiant.dec);
  }
  if (!view.camera) params.set('framing', 'auto');
  for (const [fields, values] of [[cameraFields, view.camera], [locationFields, view.location]]) {
    if (!values) continue;
    // Six decimals preserve sub-arcsecond framing and sub-meter coordinates.
    for (const [key, field] of Object.entries(fields)) {
      const [name] = field;
      const value = Number(fieldValue(values[key], field).toFixed(6));
      if (key !== 'roll' || value !== 0) params.set(name, value);
    }
  }
  if (view.location.placeId) params.set('place', view.location.placeId);
  // Keep shower edits exact so their modified status survives a shared link.
  for (const key of parameterKeys(view.shower, presets)) params.set(key, view.parameters[key]);
  for (const [id, value] of Object.entries(view.selects)) {
    // Record even the default panorama so future defaults cannot change a shared view.
    if (id === 'panorama' || value !== viewSelects[id][0]) params.set(id, value);
  }
  for (const [id, [name, initial]] of Object.entries(layerFields)) {
    if (view.layers[id] !== initial) params.set(name, view.layers[id] ? 'on' : 'off');
  }
  if (view.running) params.set('sky-clock', 'running');
  url.hash = params.toString();
  return url;
}
