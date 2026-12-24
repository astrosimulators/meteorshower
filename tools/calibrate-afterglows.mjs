// SPDX-License-Identifier: AGPL-3.0-only
// Estimate global line gains from time to visual disappearance. These
// historical means do not supply a split incidence or a profile shape.
import assert from 'node:assert/strict';
import { flights } from './afterglow-flights.mjs';
import { windows, exposure, integrate, sightline, headEnd } from './afterglow-visibility.mjs';
import { surveySkies } from './afterglow-sky.mjs';
import { oxygenScale, metalScale, referenceLux } from '../site/meteor/train-photometry.js';

const { gain } = surveySkies()[0];
const sampleSize = Number(process.argv[2] ?? 1000);
assert(Number.isSafeInteger(sampleSize) && sampleSize > 0);

// Retain only the Pareto frontier of each exposure. The dust term
// stays fixed as the oxygen and metal gains vary independently.
function series(id, mag) {
  const records = [];
  for (const altitude of [30, 50, 75]) {
    for (const { solved, deposition } of flights(id, altitude, mag, sampleSize, 51000 + 100 * altitude)) {
      const path = sightline(deposition);
      const end = headEnd(solved);
      const gas = new Float64Array(path.length), vapor = new Float64Array(path.length);
      const dust = new Float64Array(path.length);
      const light = [];
      for (let t = 0; t < windows; t++) {
        integrate(path, end + t * exposure, exposure, gas, vapor, dust);
        for (let i = 0; i < path.length; i++) {
          const local = gain[path[i].index];
          gas[i] *= local / oxygenScale;
          vapor[i] *= local / metalScale;
          dust[i] *= local;
        }
        const offset = light.length;
        for (let i = 0; i < path.length; i++) {
          if (gas[i] + vapor[i] + dust[i] === 0) continue;
          let dominated = false;
          for (let j = light.length - 3; j >= offset; j -= 3) {
            if (light[j] >= gas[i] && light[j + 1] >= vapor[i] && light[j + 2] >= dust[i]) { dominated = true; break; }
            if (light[j] <= gas[i] && light[j + 1] <= vapor[i] && light[j + 2] <= dust[i]) light.splice(j, 3);
          }
          if (!dominated) light.push(gas[i], vapor[i], dust[i]);
        }
        light.push(-1, -1, -1);
      }
      records.push(Float64Array.from(light));
    }
  }
  return (oxygen, metal) => {
    let count = 0;
    for (const light of records) {
      let visible = false;
      for (let i = 0; i < light.length; i += 3) {
        if (light[i] < 0) {
          if (visible) count++;
          visible = false;
        } else if (light[i] * oxygen + light[i + 1] * metal + light[i + 2] >= 1) visible = true;
      }
    }
    return count * exposure / records.length;
  };
}

function fit(duration) {
  let lo = 0, hi = 1;
  while (duration(hi) < 1 && hi < 128) hi *= 2;
  assert(duration(hi) >= 1, 'No duration crossing within calibration range');
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (duration(mid) < 1) lo = mid;
    else hi = mid;
  }
  return hi;
}
const per = series('perseids', -1), gem = series('geminids', -2);
let o = 0, m = 0;
for (let i = 0; i < 5; i++) {
  o = fit(x => per(x, m));
  m = fit(x => gem(o, x));
}
assert([per(o, m), gem(o, m)].every(t => Math.abs(t - 1) < 0.01), 'Duration fit did not converge');
console.log({ oxygenLux: o * referenceLux, metalLux: m * referenceLux,
  fittedSeconds: [per(o, m), gem(o, m)],
  implementedSeconds: [per(oxygenScale, metalScale), gem(oxygenScale, metalScale)] });
