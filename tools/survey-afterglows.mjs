// SPDX-License-Identifier: AGPL-3.0-only
// Matched all-sky flights at every background, including nondetections.
import assert from 'node:assert/strict';
import { flights } from './afterglow-flights.mjs';
import { observe } from './afterglow-visibility.mjs';
import { surveySkies } from './afterglow-sky.mjs';
import { createShowerState } from '../site/showers/shower-state.js';

const { presets } = createShowerState();
const size = Number(process.argv[2] ?? 1000);
const chosen = process.argv[3];
assert(Number.isSafeInteger(size) && size > 0);
if (chosen) assert(Object.hasOwn(presets, chosen), 'Unknown survey preset');
const skies = surveySkies();

function measure(id, altitude, magnitude) {
  const { speed, r } = presets[id];
  const counts = skies.map(() =>
    ({ seen: 0, peaks: 0, repeated: 0, single: 0, sustained: 0, deep: 0, sensitive: 0, insensitive: 0, duration: 0 }));
  let attempts = 0;
  for (const flight of flights(id, altitude, magnitude, size)) {
    attempts = flight.attempt;
    observe(flight, skies).forEach((sample, i) => {
      const row = counts[i];
      row.seen += sample.duration > 0;
      row.peaks += sample.peaks >= 1;
      row.repeated += sample.repeated >= 1;
      row.single += sample.single >= 1;
      row.sustained += sample.sustained >= 1;
      row.deep += sample.deep >= 1;
      row.sensitive += sample.sustained >= 0.5;
      row.insensitive += sample.sustained >= 2;
      row.duration += sample.duration;
    });
  }
  // The same physical paths are reused across skies. Adding sky light
  // must never reveal a peak, deepen a dip or increase time above threshold.
  const bySky = new Map(skies.map(({ name }, i) => [name, counts[i]]));
  for (const [a, b] of [['B1', 'B4'], ['B4', 'B6'], ['B6', 'B8'], ['B1', 'B1+moon'],
    ['B1+moon', 'B6+moon'], ['B6', 'B6+moon'], ['B1', 'B1+twilight']]) {
    for (const key of Object.keys(counts[0])) {
      assert(bySky.get(a)[key] >= bySky.get(b)[key], `${id} ${altitude}° m=${magnitude} ${key} ${a} vs ${b}`);
    }
  }
  counts.forEach(({ seen, peaks, repeated, single, sustained, deep, sensitive, insensitive, duration }, i) => {
    assert(deep <= sustained && sustained <= single && single <= seen && seen <= size);
    assert(sustained <= repeated && repeated <= peaks && single <= peaks && peaks <= seen);
    assert(insensitive <= sustained && sustained <= sensitive && sensitive <= size);
    console.log([id, speed, r, altitude, magnitude ?? '<=-1', skies[i].name, attempts, size,
      seen, peaks, repeated, single, sustained, deep, sensitive, insensitive, (duration / size).toFixed(4)].join(','));
  });
}

console.log('preset,km_s,r,radiant_deg,apparent_mag,sky,attempts,solved,seen,peaks,repeated,single,sustained,deep,threshold_half,threshold_double,mean_seconds');
for (const id of chosen ? [chosen] : Object.keys(presets)) {
  for (const altitude of [15, 30, 50, 75]) {
    for (const magnitude of [null, 2, 1, 0, -1, -2, -3, -4, -5, -7]) measure(id, altitude, magnitude);
  }
}
