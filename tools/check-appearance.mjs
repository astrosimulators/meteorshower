// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { exposureSamples } from './exposure-samples.mjs';
import { readFileSync } from 'node:fs';
import { reference, linear } from '../site/sky/meteor-optics.js';
import { fieldTransform } from '../site/sky/field-transform.js';
import { applyAppearance, colorResponse, responseSamples, visualObserver } from '../site/sky/appearance.js';
import { movingChroma, observerScales } from '../site/meteor/meteor-observer.js';
import { darkSkyLuminance, zeroMagnitudeLux, darkPointThreshold, magnitudeFlux, fluxIlluminance } from '../site/sky/photometry.js';

// check.py supplies values evaluated by the native sky implementation.
if (process.argv.length > 2) {
  const native = process.argv.slice(2, 5).map(Number);
  const samples = process.argv.slice(5).map(Number);
  assert.equal(samples.length, exposureSamples.flat().length);
  exposureSamples.flat().forEach((x, i) => assert(Math.abs(samples[i] - x) < 1e-12));
  const js = { darkSkyLuminance, zeroMagnitudeLux, darkPointThreshold };
  assert.equal(native.length, Object.keys(js).length);
  Object.entries(js).forEach(([name, value], i) => {
    assert.ok(Math.abs(native[i] / value - 1) < 1e-12, name + ' differs from sky engine');
  });
}

// Source profiles decoded in native GLSL and in the overlay must agree.
const light = readFileSync(new URL('../engine/data/shaders/scene_light.glsl', import.meta.url), 'utf8');
const [, code, range, zero] = light.match(/scene_light\(vec3\(([\d.]+) \/ ([\d.]+)\) \+ increment\) - ([\d.]+)/);
assert.equal(Number(code) / Number(range), reference);
assert(Math.abs(Number(zero) - linear(reference)) < 1e-12);

const updates = [];
const engine = {
  core: { landscapes: {} },
  HEAPF64: new Float64Array(responseSamples + 1),
  _prototype_set_observer(...args) {
    updates.push(args);
    return 8;
  },
};
const screen = { setAppearance: profile => updates.push(profile) };
const galaxy = {};
function apply(profile) {
  return applyAppearance(engine, screen, galaxy, profile);
}

for (const override of [
  { eyeWeight: 1.1 }, { darkChroma: -1 }, { motionScale: 0 }, { pointLux: 0 },
  { recognitionSlope: -1 }, { saturationRatio: 0 }, { surfaceLight: 0 },
  { sceneStops: NaN }, { nightExponent: 0 }, { catalogBrightness: -1 }, { pointLux: undefined },
]) {
  assert.throws(() => apply({ ...visualObserver, ...override }), RangeError);
}
assert.deepEqual(updates, []);
assert.deepEqual(galaxy, {});
assert.deepEqual(engine.core.landscapes, {});

const alternative = {
  ...visualObserver, eyeWeight: 0, sceneStops: 0, nightExponent: 1, surfaceLight: 0.04, catalogBrightness: 1,
};
for (const profile of [visualObserver, alternative, { ...visualObserver, eyeWeight: 0.4 }, visualObserver]) {
  const curve = apply(profile);
  const { pointLux, motionScale, surfaceLight, darkChroma, recognitionSlope, saturationRatio } = profile;
  assert.deepEqual(updates.splice(0), [
    [responseSamples, pointLux, motionScale, surfaceLight, darkChroma], profile,
  ]);
  assert.equal(galaxy.catalogBrightness, profile.catalogBrightness);
  assert.equal(engine.core.landscapes.night_exponent, profile.nightExponent);

  const observer = observerScales(profile, curve);
  const samples = new Float32Array(engine.HEAPF64.buffer, 8, responseSamples);
  assert.deepEqual(samples, observer.curve);
  assert.deepEqual(samples, colorResponse(profile));
  assert.equal(samples.at(-1), 1);
  assert(samples.every((s, i) => s >= 0 && s <= 1 && (!i || s >= samples[i - 1])));
  for (const gain of [1, 0.25, 0.001, 0]) for (const interval of [0.001, 0.018]) {
    for (let v = 0; v <= 120; v += 5) {
      const speed = v * Math.PI / 180;
      const a = interval * speed;
      const head = { position: [0, 0, 124], exposureStart: [123 * Math.sin(a), 0, 123 * Math.cos(a)], interval };
      for (let mag = -14; mag <= 6; mag++) {
        const flux = magnitudeFlux(mag);
        const light = fluxIlluminance(flux) / Math.hypot(1, speed / motionScale);
        const x = light / (pointLux + darkPointThreshold * (1 / gain - 1));
        const color = x / (x + saturationRatio) / (1 + x ** -recognitionSlope);
        const expected = 1 - profile.eyeWeight * (1 - color);
        assert(Math.abs(movingChroma(observer, head, flux, gain) - expected) < 0.0001);
      }
    }
  }
}

// One settled illuminant applies to the whole display. No zoom, phase,
// angular size or transient flash enters the white-point calculation.
const transform = fieldTransform(visualObserver);
const identity = [1,0,0,0,1,0,0,0,1];
for (const lux of [0, 0.0001, 0.1, 100, 100000])
  assert(transform(lux, lux, lux).every((x, i) => Math.abs(x - identity[i]) < 1e-7));
const source = [0.18, 0.13, 0.08];
const warm = [...transform(...source)];
const adapted = source.map((_, i) => source.reduce((s, x, j) => s + x * warm[3*j+i], 0));
assert(adapted[0] < source[0] && adapted[2] > source[2] && adapted[0] > adapted[2]);
assert.deepEqual([...fieldTransform({ ...visualObserver, eyeWeight: 0 })(...source)], identity);
assert.deepEqual([...transform(0, 0, 0)], identity);
assert.deepEqual([...transform(...source)], warm);
