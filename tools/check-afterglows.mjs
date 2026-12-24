// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { apertureFactor, lineGeometry, referenceLux } from '../site/meteor/train-photometry.js';
import { promptExposure } from '../site/meteor/train-display.js';
import { magnitudeFlux } from '../site/sky/photometry.js';
import { continuity, exposure, integrate, observe, resolvedGaps, sightline } from './afterglow-visibility.mjs';
import { surveySkies } from './afterglow-sky.mjs';
import { flights } from './afterglow-flights.mjs';
import { promptLines, trainProfile } from './train-optics-reference.mjs';

const skies = surveySkies();
const [dark, rural, city, bright, moon, both, twilight] = skies;
const zenith = 90 * 181;
assert(Math.abs(dark.gain[zenith] - 1) < 1e-6);
for (const sky of skies) assert(sky.gain.every(g => g > 0 && g <= 1));
assert(dark.gain[zenith] > rural.gain[zenith] && rural.gain[zenith] > city.gain[zenith]);
assert(city.gain[zenith] > bright.gain[zenith]);
assert(moon.gain[45 * 181] < moon.gain[45 * 181 + 180]);
assert(both.gain[zenith] < Math.min(city.gain[zenith], moon.gain[zenith]));
assert(twilight.gain[zenith] < rural.gain[zenith]);
assert(Math.abs(referenceLux / 1.94e-9 - 1) < 0.001);
const transverse = r => apertureFactor(lineGeometry([-12, 0, r], [12, 0, r]), r);
assert(Math.abs(transverse(100) / transverse(200) - 2) < 0.002);
const endOn = lineGeometry([0, 0, 90], [0, 0, 110]);
assert.equal(apertureFactor(endOn, 100) / apertureFactor(endOn, 200), 4);

// Numerical cross-check on exposures that start before, during and
// after the rapid oxygen rise. The reference also has nonzero late light.
const parcel = { depositedAt: 0, position: [0, 0, 100], greenRise: 0.03, greenDecayRate: 2.5,
  greenStrength: 3, redStrength: 4, metalStrength: 5, delayedMetal: 3.8,
  lowFraction: 0.28, coolingTime: 0.15, depletion: 0.35, vapor: 1, ionYield: 0.5,
  initialSpread: 0.02, diffusion: 0.000012, loss: 0.5, oxidant: 0.5 };
for (const t of [-0.2, -0.037, 0, 0.5, 1.7, 9.95, 12]) {
  const a = [], b = [], dust = [];
  integrate(sightline({ track: [parcel] }), t, exposure, a, b, dust);
  let integral = 0;
  for (let i = 0; i < 1000; i++) integral += promptLines(parcel, t + (i + 0.5) * exposure / 1000).signal;
  assert(Math.abs(a[0] + b[0] + dust[0] - integral / 1000) < 2e-6);
}

// Compare adjacent one-second exposures, as in Spurný et al., Fig. 5.
// These are reference envelopes before local charge depletion.
for (const [lowFraction, retention] of [[0, 0.503], [1, 0.648]]) {
  const point = { ...parcel, metalStrength: 1, delayedMetal: 1, lowFraction, depletion: 0 };
  const path = sightline({ track: [point] });
  const light = start => {
    const metal = [];
    integrate(path, start, 1, [], metal, []);
    return metal[0];
  };
  assert(Math.abs(light(1) / light(0) - retention) < 0.003);
}

// Compare parcels after the oxygen rise. Even for a bright source,
// display compression must not flatten the dip or stretch the fade.
const oxygen = { ...parcel, redStrength: 0, metalStrength: 0, delayedMetal: 0,
  vapor: 0 };
let last = 0;
for (const greenStrength of [1, 10, 100, 1000]) {
  const point = { ...oxygen, greenStrength };
  const early = trainProfile(point, 0.2, 10).alpha;
  const late = trainProfile(point, 0.8, 10).alpha;
  assert(early > last && early < 1);
  const ratio = promptLines(point, 0.8).signal / promptLines(point, 0.2).signal;
  assert(Math.abs(late / early - ratio) < 1e-10);
  last = early;
}
const exposed = promptExposure(parcel);
assert(Math.abs(exposed.delayedMetal / exposed.metalStrength - parcel.delayedMetal / parcel.metalStrength) < 1e-12);

const find = (light, spacing = 0.01, limits = light.map(() => 1)) =>
  resolvedGaps(light.map((_, i) => ({ angle: i * spacing })), light, limits, magnitudeFlux(0.5));
const two = [0, 7, 2, 6, 0];
assert(!find([0, 0, 0, 0, 0]).length);
assert(!find([0, 7, 6, 5, 0]).length);
assert(!find([0, 7, 5, 6, 0]).length);
assert(!find(two, 0.001).length);
assert(find([0, 2, 1, 2, 0])[0].score < 1);
assert(find(two, 0.01, [1, 1, 7, 1, 1])[0].score < 1);
assert(continuity(find(two), find(two)) > 1);
assert.equal(continuity(find(two), find([0, 0, 0, 0, ...two])), 0);
const empty = observe({ solved: { dt: 0.01, samples: [{ flux: 3 }] } }, skies);
assert(empty.every(s => s.sustained === 0 && s.duration === 0));

// Different flight seeds from the duration fit and the tabulated survey.
// Check the calibration anchors with tolerances for finite sampling.
for (const [id, mag] of [['perseids', -1], ['geminids', -2]]) {
  let duration = 0, illuminated = 0;
  for (const altitude of [30, 50, 75]) {
    for (const flight of flights(id, altitude, mag, 150, 320000 + altitude * 200)) {
      const [a, b] = observe(flight, [dark, both]);
      duration += a.duration;
      illuminated += b.duration;
      assert(a.duration >= b.duration && a.sustained >= b.sustained);
    }
  }
  assert(Math.abs(duration / 450 - 1) < 0.12 && illuminated < duration);
  console.log(id, mag, 'mean seconds at B1 and B6 + Moon', (duration / 450).toFixed(3), (illuminated / 450).toFixed(3));
}
console.log('Afterglow line photometry, exposure integration, angular resolution and contrast checks passed.');
