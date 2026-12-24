// SPDX-License-Identifier: AGPL-3.0-only
import { mix, radians } from '../math.js';
import { minute, sunsetAltitude } from './observing.js';
import { darkSkyLuminance, magnitudeFlux } from './photometry.js';

// One typical dark-sky fluctuation in V (Patat 2003, Table 4) is a
// practical planning threshold, not a visual detection limit. A brighter
// sky has a lower magnitude. Convert the change once, in linear light.
const moonlitBrighteningMag = 0.20;
const moonlitExcess = magnitudeFlux(-moonlitBrighteningMag) - 1;

// Keep the exact five-minute Sun and Moon grid, including both endpoints.
// Interpolate only the slow diffuse contribution for the first paint. Near
// the Sun the zodiacal model changes steeply inside 15° (docs/zodiacal-light.md).
// Resolve any interval touching that cone at full density from the start.
const interval = 12; // one hour on the five-minute grid
const stride = 4; // solar altitude, natural background, sunlight, moonlight
const bytes = Float64Array.BYTES_PER_ELEMENT;

// Sample the same natural sky as the timeline at one instant. Reuse the
// observer, with one independent row per site. The native time grid
// needs two endpoints even for a single instant.
export function peakLuminances(engine, date, sites) {
  const observer = engine.observer.clone();
  const utc = engine.date2MJD(date);
  const count = Math.max(2, sites.length);
  const rows = engine._malloc(count * stride * bytes);
  const geometry = engine._prototype_night_alloc(count);
  try {
    if (!rows || !geometry) throw Error('Cannot allocate peak light sample');
    sites.forEach((site, index) => {
      observer.latitude = site.latitude * radians;
      observer.longitude = site.longitude * radians;
      observer.elevation = site.elevation;
      observer.utc = utc;
      engine._observer_update(observer.v, false);
      engine._prototype_night_light(observer.v, utc, utc, count, index, index + 1, rows, geometry);
    });
    engine._prototype_night_refine(geometry, rows, 0, sites.length);
    const heap = engine.HEAPF64;
    return sites.map((_, index) => {
      const i = rows / bytes + index * stride;
      return heap[i + 1] + heap[i + 2] + heap[i + 3];
    });
  } finally {
    engine._free(geometry);
    engine._free(rows);
    observer.destroy();
  }
}

export function* nightLight(engine, observer, { start, end }) {
  const count = 1 + Math.ceil((end - start) / (5 * minute));
  const last = count - 1;
  const startMjd = engine.date2MJD(start);
  const endMjd = engine.date2MJD(end);
  const rows = engine._malloc(count * stride * bytes);
  const offset = rows / bytes;
  const geometry = engine._prototype_night_alloc(count);
  let pending = true;
  try {
    if (!rows || !geometry) throw Error('Cannot allocate night light samples');
    const light = new Array(count);

    // Heap views may change between frames. Copy the result before
    // yielding and never store native data in a completed timeline.
    function resolve(first, limit) {
      if (!pending) return;
      engine._prototype_night_refine(geometry, rows, first, limit);
      const heap = engine.HEAPF64;
      for (let i = first; i < limit; i++) light[i].night = heap[offset + i * stride + 1];
    }

    // One chronological ephemeris pass. Batches share the previous
    // endpoint, so neither an anchor nor a partial final hour is lost.
    for (let a = 0; a < last; a += interval) {
      const b = Math.min(a + interval, last);
      const first = a === 0 ? 0 : a + 1;
      engine._prototype_night_light(observer.v, startMjd, endMjd, count, first, b + 1, rows, geometry);
      const heap = engine.HEAPF64;
      let highestSun = a === 0 ? -90 : light[a].altitude;
      for (let i = first; i <= b; i++) {
        const j = offset + i * stride;
        highestSun = Math.max(highestSun, heap[j]);
        light[i] = { altitude: heap[j], night: heap[j + 1], solar: heap[j + 2], moon: heap[j + 3] };
      }
      if (highestSun >= 90 - 15) {
        resolve(first, b + 1);
      } else {
        if (a === 0) resolve(0, 1);
        resolve(b, b + 1);
        for (let i = a + 1; i < b; i++) {
          light[i].night = mix(light[a].night, light[b].night, (i - a) / (b - a));
        }
      }
      yield;
    }

    yield { light, resolve };
    const batch = 16;
    for (let first = 0; first < count; first += batch) {
      resolve(first, Math.min(first + batch, count));
      yield;
    }
    return { light };
  } finally {
    pending = false;
    engine._free(geometry);
    engine._free(rows);
  }
}

// Interpolate the contributions between the two surrounding samples.
export function skyCondition(a, b, fraction, artificial) {
  const at = key => mix(a[key], b[key], fraction);
  if (at('altitude') >= sunsetAltitude) return 'day';
  // The Sun's direction of travel also works for clipped polar windows.
  if (at('altitude') > -18) return b.altitude > a.altitude ? 'dawn' : 'dusk';

  // Compare with this same sky without scattered moonlight. Bright urban
  // backgrounds therefore need more lunar light to change the label.
  const night = at('night');
  const moonless = night + artificial + at('solar');
  if (at('moon') >= moonless * moonlitExcess) return 'moonlit';
  // Classify the site against the same reference as the Bortle scale.
  // Zodiacal light passing overhead changes lunar contrast, not the site.
  return artificial > darkSkyLuminance ? 'skyglow' : 'dark';
}
