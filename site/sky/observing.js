// SPDX-License-Identifier: AGPL-3.0-only
import { clamp, direction, dot, radians } from '../math.js';

export const minute = 60000;
const hour = 60 * minute;
const day = 24 * hour;
export const sunsetAltitude = -50 / 60;

// One geometric observing rule. The engine returns solar altitude in
// radians and the map compares unit-vector heights per pixel.
const observingSunLimit = -12 * radians;
const observingSunHeight = Math.sin(observingSunLimit);
export const aboveHorizon = height => height > 0;

// Allow for sub-second rounding when the engine converts between UTC and MJD.
export const isPeakTime = (time, peak) => Math.abs(time - peak) < 1000;

export const universalTimeLabel = date => date.getUTCFullYear() < 1960 ? 'UT' : 'UTC';

// Unwrapped longitude in degrees, for differences around a shower peak.
// The USNO solar approximation includes the annual variation in orbital
// speed. An arbitrary constant cancels in all differences.
// https://aa.usno.navy.mil/faq/sun_approx
const j2000 = Date.UTC(2000, 0, 1, 12);
export function solarLongitude(time) {
  const days = (time - j2000) / day;
  const anomaly = (357.529 + 0.98560028 * days) * radians;
  return 280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly);
}

export function radiantDirection({ ra, dec, epoch, radiantDrift }, time) {
  if (!radiantDrift) return direction(ra * radians, dec * radians);
  const longitudeOffset = clamp(solarLongitude(time) - solarLongitude(epoch), -30, 30);
  const declination = clamp(dec + radiantDrift[1] * longitudeOffset, -90, 90);
  return direction((ra + radiantDrift[0] * longitudeOffset) * radians, declination * radians);
}

function peakGeometry(engine, date, preset) {
  const observer = engine.observer.clone();
  const sun = engine.getObj('NAME Sun');
  try {
    observer.latitude = 0;
    observer.longitude = 0;
    observer.elevation = 0;
    observer.utc = engine.date2MJD(date);
    // getInfo updates the clone's astrometry for the peak UTC.
    const solarPosition = sun.getInfo('radec', observer);
    const earthDirection = position => {
      const [north, east, up] = engine.convertFrame(observer, 'ICRF', 'OBSERVED_GEOM', position);
      const norm = Math.hypot(north, east, up);
      // At the equator on the Greenwich meridian, Up/East/North are X/Y/Z.
      return [up / norm, east / norm, north / norm];
    };
    return { sun: earthDirection(solarPosition), radiant: earthDirection(radiantDirection(preset, date.getTime())) };
  } finally {
    sun.destroy();
    observer.destroy();
  }
}

export function visibleRadiantHeight(geometry, zenith) {
  if (dot(zenith, geometry.sun) > observingSunHeight) return 0;
  const height = dot(zenith, geometry.radiant);
  return aboveHorizon(height) ? height : 0;
}

// Use the same geometric horizon and solar limit for map shading,
// site selection and the time selector. The activity curve stays global.
export function observingPeaks(engine, shower) {
  return shower.activity.peaks.map(time => {
    const date = new Date(time);
    return { date, geometry: peakGeometry(engine, date, shower.current) };
  });
}

export const siteZenith = site => direction(site.longitude * radians, site.latitude * radians);

export function peakRadiantAltitude({ geometry }, site) {
  return Math.asin(clamp(dot(siteZenith(site), geometry.radiant), -1, 1)) / radians;
}

export function peakObstruction({ geometry }, site) {
  const zenith = siteZenith(site);
  if (visibleRadiantHeight(geometry, zenith) > 0) return null;
  const sun = dot(zenith, geometry.sun);
  if (sun > observingSunHeight) return sun > 0 ? 'daylight' : 'twilight';
  return 'below';
}

export function visiblePeaks(peaks, site) {
  return peaks.filter(peak => !peakObstruction(peak, site));
}

// A crossing belongs to the visible side, to within one second. The
// chart, starting time and custom calendar all use this boundary convention.
function* intervals(times, values, valueAt, passes) {
  const result = [];
  let start = passes(values[0]) ? times[0] : null;
  for (let i = 1; i < times.length; i++) {
    const wasInside = passes(values[i - 1]);
    if (wasInside === passes(values[i])) continue;
    let low = times[i - 1];
    let high = times[i];
    while (high - low > 1000) {
      const middle = Math.round((low + high) / 2);
      if (passes(valueAt(middle)) === wasInside) low = middle;
      else high = middle;
    }
    yield;
    if (wasInside) {
      result.push([start, low]);
      start = null;
    } else {
      start = high;
    }
  }
  if (start !== null) result.push([start, times.at(-1)]);
  return result.filter(([first, last]) => last > first);
}

function nearestWindow(windows, reference) {
  const distance = ([start, end]) => Math.max(start - reference, reference - end, 0);
  // Intervals are chronological. Prefer the earlier one on an exact tie.
  return windows.reduce((best, window) => distance(window) < distance(best) ? window : best);
}

// Custom showers follow one local evening, including during polar night.
export function* findNightWindow(reference, altitudeAt) {
  const from = reference - day / 2;
  // A preserved UTC can land anywhere in the final minute of polar
  // night. Only the instant of the next solar noon starts a new date.
  const to = reference + day / 2 - 1;
  const times = [];
  const altitudes = [];
  for (let t = from; t < to; t += 15 * minute) {
    times.push(t);
    altitudes.push(altitudeAt(t));
    if (times.length % 24 === 0) yield;
  }
  times.push(to);
  altitudes.push(altitudeAt(to));
  const nights = yield* intervals(times, altitudes, altitudeAt, altitude => altitude <= sunsetAltitude);
  if (!nights.length) return null;
  const [start, end] = nearestWindow(nights, reference);
  return { start, end, continuous: start === from || end === to };
}

// Sample both directions in one chronological pass. At a given UTC the
// second query reuses the first one's observer update. Only crossings need
// more samples. The light gradient can be computed independently afterwards.
export function* observingBands({ start, end }, heightAt, solarAltitudeAt) {
  const times = [];
  const heights = [];
  const solar = [];
  for (let time = start; ; time = Math.min(time + 5 * minute, end)) {
    times.push(time);
    heights.push(heightAt(time));
    if (solarAltitudeAt) solar.push(solarAltitudeAt(time));
    if (time === end) break;
    if (times.length % 24 === 0) yield;
  }
  const radiant = yield* intervals(times, heights, heightAt, aboveHorizon);
  const observing = [];
  if (solarAltitudeAt && radiant.length) {
    const dark = yield* intervals(times, solar, solarAltitudeAt, altitude => altitude <= observingSunLimit);
    for (const [dusk, dawn] of dark) {
      for (const [rise, set] of radiant) {
        const left = Math.max(dusk, rise);
        const right = Math.min(dawn, set);
        if (left < right) observing.push([left, right]);
      }
    }
  }
  return { radiant, observing };
}
