// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { trainAtmosphere } from '../../site/meteor/train-atmosphere.js';
import { trainEmission } from '../../site/meteor/train-emission.js';
import { earthRadius } from '../../site/meteor/meteor-environment.js';
import { seededRandom } from './fixtures.mjs';

function parcel(field, height, position = [0, 0, height]) {
  const result = { vapor: 1 };
  field(result, { position, depositionAltitude: height });
  return result;
}

const site = { latitude: 0.73, longitude: Math.PI, utc: -1.1e9 };
const local = trainAtmosphere(earthRadius, site);
const at = parcel(local, 90);
const otherSide = parcel(trainAtmosphere(earthRadius, { ...site, longitude: -Math.PI }), 90);
const delta = (v, w) => Math.hypot(...v.map((x, i) => x - w[i]));
assert(delta(at.wind, otherSide.wind) < 1e-10);
assert(delta(at.perturbation, otherSide.perturbation) < 1e-10);
assert(delta(at.wind, parcel(local, 90.001).wind) < 0.0002);
assert(delta(at.wind, parcel(trainAtmosphere(earthRadius, { ...site, utc: site.utc + 3600 }), 90).wind) > 0.001);

// Two observers sample the same air parcel on the equator. Rotate the
// downrange observer's east/up components back into the first site's axes.
const theta = 0.05;
const equator = longitude => trainAtmosphere(earthRadius, { ...site, longitude, latitude: 0 });
const overhead = parcel(equator(0), 90);
const r = earthRadius + 90, s = Math.sin(theta), c = Math.cos(theta);
const distant = parcel(equator(theta), 90, [0, -r * s, r * c - earthRadius]);
for (const key of ['wind', 'perturbation']) {
  const [n, e, u] = distant[key];
  assert(delta(overhead[key], [n, c * e + s * u, c * u - s * e]) < 1e-10);
}
for (const key of ['diffusion', 'loss', 'oxidant']) {
  assert(Math.abs(overhead[key] - distant[key]) < 1e-12);
  assert(Math.abs(at[key] - otherSide[key]) < 1e-12);
}
const lower = parcel(local, 86), upper = parcel(local, 97);
assert(lower.loss > upper.loss);
assert(at.oxidant > parcel(local, 78).oxidant && at.oxidant > parcel(local, 102).oxidant);

// Broad distribution checks catch constant winds, fixed-direction drift,
// periodic curls everywhere, and loss of either diffusion regime.
const random = seededRandom(4201);
let weak = 0, strong = 0, west = 0, quiet = 0, turbulent = 0;
let calmDiffusion = 0, shearDiffusion = 0;
const count = 12000;
for (let i = 0; i < count; i++) {
  const field = trainAtmosphere(earthRadius, {
    latitude: Math.asin(2 * random() - 1), longitude: 2 * Math.PI * random(), utc: random() * 1e10 - 5e9,
  });
  const height = 85 + random() * 15;
  const point = parcel(field, height);
  assert(Math.hypot(...point.perturbation) <= 0.047);
  assert(delta(point.wind, point.perturbation) < 0.18);
  const shear = 1000 * delta(parcel(field, height - 0.5).wind, parcel(field, height + 0.5).wind);
  weak += shear < 20;
  strong += shear > 40;
  if (shear < 20) calmDiffusion += point.diffusion;
  if (shear > 40) shearDiffusion += point.diffusion;
  west += point.wind[1] < 0;
  quiet += point.diffusion <= 0.000020;
  turbulent += point.diffusion >= 0.000200;
  assert(point.diffusion >= trainEmission.quietDiffusion && point.diffusion <= trainEmission.turbulentDiffusion);
}
assert(weak > count * 0.35 && weak < count * 0.65);
assert(strong > count * 0.04 && strong < count * 0.18);
assert(west > count * 0.3 && west < count * 0.7);
assert(quiet > 0 && turbulent > 0);
assert(shearDiffusion / strong > 2 * calmDiffusion / weak,
  'Large measured velocity gradients must promote mixing');
