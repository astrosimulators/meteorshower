// SPDX-License-Identifier: AGPL-3.0-only
import { luminousLayerAltitude } from '../meteor/meteor-sampling.js';
import { defaultPreset, showerGroups } from './presets.js';
import { showerActivity, steadyActivity } from './shower-activity.js';
import { entrySpeedCeiling } from './entry-speed.js';
import { annualReturn, isAnnual, upcomingYear, validYear } from './annual.js';

export const peakRateLimit = 200_000;
// Only keys in a shower's limits can be edited, marked modified or shared.
// The speed envelope belongs to the flight solver regardless of editability.
const namedShowerLimits = {
  zhr: { min: 0, max: peakRateLimit, step: 1 },
  r: { min: 1.5, max: 4, step: 'any' },
};

// Custom showers are synthesized for an observing instant. They have no
// catalog entry, associated material measurements, drift or activity peaks.
export const customId = 'custom';
const customLimits = { ...namedShowerLimits, speed: { min: 11, step: 'any' } };
export function parameterKeys(id, presets) {
  return Object.keys(id === customId ? customLimits : presets[id].limits);
}

function customShower({ ra, dec }, utc) {
  const speedCeiling = entrySpeedCeiling({ ra, dec }, utc.getTime());
  // Never round the editable limit above the solver's physical ceiling.
  const max = Math.floor(speedCeiling * 10) / 10;
  return {
    custom: true, label: 'Custom shower', labelZh: '自定义流星雨', ra, dec,
    zhr: 3000, r: 2.2, speed: Math.min(40, max), speedCeiling,
    limits: { ...customLimits, speed: { ...customLimits.speed, max } },
    // Use the sampler's standard shell and generic cometary material.
    targetAltitude: luminousLayerAltitude, maximumMass: 1,
  };
}

export function validParameter(preset, key, value) {
  if (!Object.hasOwn(preset.limits, key)) return false;
  const { min, max, step } = preset.limits[key];
  return Number.isFinite(value) && value >= min && value <= max && (step === 'any' || Number.isInteger(value));
}

// Both selection and link decoding resolve a shower from the same context.
// Invalid input must never partially replace the active shower.
export function resolveShower(id, presets, view) {
  const recurring = isAnnual(id);
  if (!recurring && view?.year !== undefined) return null;
  if (id !== customId) {
    if (!Object.hasOwn(presets, id)) return null;
    const model = { ...presets[id] };
    if (recurring) {
      model.year = view?.year ?? upcomingYear(id);
      if (!validYear(model.year)) return null;
      const annual = annualReturn(id, model.year);
      model.zhr = annual.zhr;
      model.epoch = annual.epoch;
      model.annual = annual;
      model.forecast = annual.forecast;
    }
    model.speedCeiling = entrySpeedCeiling(model, model.epoch);
    return model;
  }
  const { radiant, utc } = view ?? {};
  if (!radiant || !Number.isFinite(radiant.ra) || radiant.ra < 0 || radiant.ra >= 360
      || !Number.isFinite(radiant.dec) || Math.abs(radiant.dec) > 90
      || !(utc instanceof Date) || !Number.isFinite(utc.getTime())) return null;
  return customShower(radiant, utc);
}

export function createShowerState() {
  const presets = Object.fromEntries(showerGroups.flatMap(group => Object.entries(group.presets)
    .map(([id, preset]) => [id, { limits: namedShowerLimits, ...preset, forecast: group.forecast }])));
  let id = defaultPreset;
  let reference = resolveShower(id, presets);
  let activity = showerActivity(id, reference);
  let current = { ...reference };
  // An explicit rate can coincide with the default in an intermediate year.
  let overrides = new Set();

  function checkEdit(preset, key, value) {
    if (!validParameter(preset, key, value)) throw new RangeError(`Invalid shower parameter ${key}: ${value}`);
  }

  function apply(next, model, edits, held = []) {
    for (const [key, value] of Object.entries(edits)) checkEdit(model, key, value);
    id = next;
    reference = model;
    activity = model.custom ? steadyActivity : showerActivity(id, reference);
    current = { ...model, ...edits };
    overrides = new Set(Object.keys(edits).filter(key => edits[key] !== model[key] || held.includes(key)));
  }

  // A retained edit can match the selected year's preset. Custom showers
  // have no catalog values to differ from, even when they have saved edits.
  function isModified(key, value = current[key]) {
    return !reference.custom && Object.hasOwn(reference.limits, key) && value !== reference[key];
  }

  function parameters() {
    return Object.fromEntries(parameterKeys(id, presets).map(key => [key, current[key]]));
  }

  return {
    presets,
    // Only the active row follows the simulation. Other annual rows
    // resolve from today's date, just like a link without a year.
    option(next) {
      if (next === id) return reference;
      return isAnnual(next) ? resolveShower(next, presets) : presets[next];
    },
    select(next, edits = {}, view) {
      const model = resolveShower(next, presets, view);
      if (!model) throw new RangeError('Invalid shower or observing context');
      apply(next, model, edits, view?.held);
    },
    get id() { return id; },
    get reference() { return reference; },
    get current() { return current; },
    // Compare the selected return to the real calendar. Parameter edits
    // are measured separately against the preset for the selected year.
    get annualSelection() {
      if (!reference.year) return null;
      const upcoming = upcomingYear(id);
      return { upcoming, isUpcoming: reference.year === upcoming };
    },
    get activity() { return activity; },
    get hasPeaks() { return activity.peaks.length > 0; },
    rateAt(time) { return activity.at(time, current.zhr); },
    get parameters() { return parameters(); },
    get edits() { return Object.fromEntries([...overrides].map(key => [key, current[key]])); },
    get held() { return [...overrides].filter(key => current[key] === reference[key]); },
    get changed() { return overrides.size > 0; },
    isModified,
    get modified() { return [...overrides].some(key => isModified(key)); },
    reset() { current = { ...reference }; overrides.clear(); },
    // A time change and a new radiant obey exactly the same speed envelope.
    reconfigure(radiant, utc, requestedSpeed = current.speed) {
      if (!current.custom) throw new RangeError('A catalog radiant is fixed');
      const model = resolveShower(id, presets, { radiant, utc });
      if (!model || !Number.isFinite(requestedSpeed)) throw new RangeError('Invalid observing context or speed');
      apply(id, model, { ...parameters(), speed: Math.min(requestedSpeed, model.limits.speed.max) });
    },
    edit(key, value) {
      checkEdit(reference, key, value);
      current[key] = value;
      if (value === reference[key]) overrides.delete(key);
      else overrides.add(key);
    },
  };
}
