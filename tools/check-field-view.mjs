// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { radians, smoothstep } from '../site/math.js';
import { MeteorVisibility, curveStart, curveStep } from '../site/sky/meteor-visibility.js';
import { createRateEstimate } from '../site/sky/rate-estimate.js';
import { buildCountedMagnitudes, buildMeteorField, countedMagnitude, meteorFieldTarget } from '../site/meteor/meteor-sampling.js';
import { magnitudeFlux } from '../site/sky/photometry.js';
import { visibleFieldFraction } from '../site/sky/field-of-view.js';

// Test with an independent forward projection of the actual flight targets.
function camera(altitude, azimuth, fov, aspect, refraction = 0, roll = 0) {
  const c = Math.cos(altitude * radians), s = Math.sin(altitude * radians);
  const a = Math.cos(azimuth * radians), b = Math.sin(azimuth * radians);
  const u = Math.cos(roll * radians), v = Math.sin(roll * radians);
  const rotation = Float32Array.of(
    -b * u - a * s * v, b * v - a * s * u, -a * c,
    a * u - b * s * v, -a * v - b * s * u, -b * c,
    c * v, c * u, -s);
  const lens = 0.5 / Math.tan(fov * radians / 4);
  return { rotation, x: lens / Math.max(1, aspect), y: lens * Math.min(1, aspect), refraction };
}

function onScreen([x, y, z], { rotation: m, x: lensX, y: lensY, refraction }) {
  if (refraction > 0) {
    const range = Math.hypot(x, y, z);
    const alt = Math.asin(z / range) / radians;
    const bend = refraction * (1 / Math.tan((alt + 10.3 / (alt + 5.11)) * radians) + 0.00189011804261);
    z = Math.hypot(x, y) * Math.tan((alt + bend) * radians);
  }
  const scale = Math.hypot(x, y, z) - m[2] * x - m[5] * y - m[8] * z;
  const u = lensX * (m[0] * x + m[3] * y + m[6] * z) / scale;
  const v = lensY * (m[1] * x + m[4] * y + m[7] * z) / scale;
  return Math.abs(u) < 0.5 && Math.abs(v) < 0.5;
}

const fullSky = camera(90, 0, 180, 1);
const ground = camera(-90, 0, 60, 1);
const views = [fullSky, camera(70, 90, 100, 0.5, 0.017, 33), camera(0, 0, 120, 1),
  camera(1, 82, 45, 1, 0.017, 15), camera(25, 60, 35, 1), camera(85, 90, 150, 2, 0.016, 60),
  camera(-40, 0, 150, 2, 0.017, 60), camera(80, 2, 2, 2, 0.017, 16)];
const directional = (x, y, z) => 0.5 + 0.25 * x / Math.hypot(x, y, z) + 0.22 * Math.cos(3 * Math.atan2(y, x));
const count = 32768;
const azimuth = 1.3;
assert.equal(visibleFieldFraction(buildMeteorField(0, 2, -Math.PI / 2), azimuth, fullSky, () => 1), 0);

for (const population of [1, 2.5, 5]) {
  for (const altitude of [-6, 1, 60]) {
    const field = buildMeteorField(2, population, altitude * radians);
    assert.equal(visibleFieldFraction(field, azimuth, ground, () => 1), 0);
    const covered = { ...fullSky, blocked: () => true };
    assert.equal(visibleFieldFraction(field, azimuth, covered, () => 1), 0);
    const half = { ...fullSky, blocked: angle => Math.sin(angle - azimuth) < 0 };
    assert(Math.abs(visibleFieldFraction(field, azimuth, half, () => 1) - .5) < .01);
    assert(Math.abs(visibleFieldFraction(field, azimuth, fullSky, () => 0.75) - 0.75) < 1e-10);
    const hits = views.map(() => 0);
    const weighted = views.map(() => 0);
    for (let i = 0; i < count; i++) {
      const point = meteorFieldTarget(field, (i + 0.5) / count, i * 0.61803398875 % 1, azimuth);
      for (let j = 0; j < views.length; j++) {
        if (!onScreen(point, views[j])) continue;
        hits[j]++;
        weighted[j] += directional(...point);
      }
    }
    for (const [j, view] of views.entries()) {
      const context = `view ${j}, r=${population}, radiant ${altitude}°`;
      const fraction = visibleFieldFraction(field, azimuth, view, () => 1);
      const response = visibleFieldFraction(field, azimuth, view, directional);
      assert(Math.abs(fraction - hits[j] / count) < 0.0015, context);
      assert(Math.abs(response - weighted[j] / count) < 0.002, context);
    }
  }
  // At high magnification a fixed whole-sky sample can miss the viewport
  // entirely. Within a small patch, doubling FOV should quadruple the rate.
  const field = buildMeteorField(0, population, 60 * radians);
  const narrow = degrees => visibleFieldFraction(field, azimuth, camera(90, 0, degrees, 1), () => 1);
  assert(narrow(0.01) > 0);
  assert(Math.abs(narrow(1) / narrow(0.5) - 4) < 0.005);
  assert(narrow(20) > narrow(10) && narrow(10) > narrow(5));
}
// A camera centered in the depressed strip must have a nonzero
// integral. An otherwise identical view just below the tangent has none.
const dipped = buildMeteorField(4.5, 1.5, 60 * radians, 97, Math.sin(-2.4 * radians));
const tangent = meteorFieldTarget(dipped, 1, 0.5);
assert(Math.abs(tangent[2] / Math.hypot(...tangent) - dipped.horizonZ) < 1e-10);
const patch = altitude => visibleFieldFraction(dipped, azimuth, camera(altitude, 90, 0.1, 1), () => 1);
assert(patch(-1.9) > 0);
assert.equal(patch(-2.6), 0);
console.log('Meteor field geometry, directional weights and narrow-view checks passed');

// Compare the CDF integral to averaging the per-span response directly
// over evenly spaced quantiles of the actual generator distribution.
const estimate = createRateEstimate();
const visibility = new MeteorVisibility();
visibility.toneRevision = 0;
visibility.skyRevision = 0;
const lens = { ...fullSky, visibility };
let reads = 0;
const sampleOffset = visibility.offset.bind(visibility);
visibility.offset = (...args) => { reads++; return sampleOffset(...args); };
for (const population of [1, 2.5, 5]) {
  for (const limit of [6.5, 4.5, 1, -4]) {
    const distribution = buildCountedMagnitudes(limit, population, -10);
    const sky = { field: buildMeteorField(0, population), radiantAzimuth: 0,
      rate: 1, flight: { distribution } };
    for (const cutoff of [6.5, 4.3, 1.2]) {
      visibility.curve.forEach((_, i, curve) => {
        curve[i] = 1 - smoothstep(cutoff - 0.25, cutoff + 0.25, curveStart + i * curveStep);
      });
      visibility.toneRevision++;
      for (const penalty of [-0.16, 0.75, 3.1]) {
        visibility.sky.fill(penalty);
        visibility.skyRevision++;
        let mean = 0;
        for (let i = 0; i < 4096; i++) {
          const magnitude = countedMagnitude(distribution, () => (i + 0.5) / 4096);
          mean += visibility.response(magnitudeFlux(magnitude), visibility.offset(0, 0, 1)) / 4096;
        }
        assert(Math.abs(estimate(sky, lens) / 60 - mean) < 0.0003);
        const samples = reads;
        assert.equal(estimate({ ...sky, rate: 2 }, lens), 2 * estimate(sky, lens));
        assert.equal(reads, samples, 'Changing only ZHR should reuse the previous integral');
      }
    }
    assert.equal(estimate(sky, { ...ground, visibility }), 0);
    assert.equal(estimate({ ...sky, rate: 0 }, lens), 0);
  }
}
console.log('Visibility-weighted rate, population normalization and camera cache checks passed');
