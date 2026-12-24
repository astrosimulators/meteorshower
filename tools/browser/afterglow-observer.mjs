// SPDX-License-Identifier: AGPL-3.0-only
import { promptExposure, trainDisplay } from '../../site/meteor/train-display.js';
import assert from 'node:assert/strict';
import { visualObserver } from '../../site/sky/appearance.js';
import { referenceLux } from '../../site/meteor/train-photometry.js';
import { lineTint, promptLines } from '../train-optics-reference.mjs';
import { exposure, integrate, sightline } from '../afterglow-visibility.mjs';

// Read a uniform short line back in linear light, independent of the final
// SDR mapping. Compare against the survey integral, not a copy of the GLSL.
async function sampleLines(cases) {
  const { fullDetail } = await import('./render-detail.js');
  const { createMeteorWebGL } = await import('./meteor/meteor-webgl.js');
  const { compactTrain, trainBounds } = await import('./meteor/meteor-packing.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const { MeteorVisibility, curveSize } = await import('./sky/meteor-visibility.js');
  const canvas = document.createElement('canvas');
  const width = canvas.width = 128, height = canvas.height = 24;
  const gl = canvas.getContext('webgl2', { antialias: false });
  const effects = createMeteorWebGL(gl);
  const trails = effects.physicalTrails;
  const target = gl.createFramebuffer();
  const pixels = new Float32Array(4 * width * height);
  const visibility = new MeteorVisibility();
  visibility.skyRevision = visibility.toneRevision = 1;
  visibility.referenceOffset = 0;
  visibility.contrast.forEach((_, i, table) => { table[i] = i % curveSize === 0 ? 1 : 0.125; });
  const results = [];
  for (const { point, age, gain, lens, pointLux } of cases) {
    const camera = { detail: fullDetail, x: lens, y: lens * width / height, visibility,
      rotation: Float32Array.of(1,0,0, 0,-1,0, 0,0,-1), refraction: 0, angularMargin: 0,
      pixelsPerRadian: width * lens / 2, maxPixelsPerRadian: width * lens };
    const track = [-16, 16].map((x, i) => ({ ...point, depositedAt: i * 0.001,
      position: [x, 0, 100], wind: [0,0,0], perturbation: [0,0,0],
      diffusion: 0.000012, initialSpread: 0.020, loss: 0.5, oxidant: 0.5, vapor: 0, ionYield: 0 }));
    const train = { track, birth: 0, duration: 10, end: 10, times: [0, 0.001],
      spanEnds: [10], bounds: trainBounds({ track }) };
    train.atlas = compactTrain(train).data;
    // Set a known threshold independently of projected size.
    visibility.sky.fill(gain === 1 ? 0 : 1);
    visibility.skyRevision++;
    const signal = [];
    for (const eyeWeight of [0, 0.5, 1]) {
      trails.setAppearance({ ...visualObserver, eyeWeight, pointLux });
      effects.begin(age, false);
      trails.train(train, age, camera, width, height, 1);
      const texture = effects.prepare(width, height, 1, camera);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const rgb = [0, 0, 0, 0];
      for (let i = 0; i < pixels.length; i++) rgb[i % 4] += pixels[i];
      signal.push(rgb);
    }
    results.push(signal);
  }
  effects.dispose();
  gl.deleteFramebuffer(target);
  if (gl.getError()) throw Error('Afterglow observer readback failed');
  return results;
}

function meanLight(point, age) {
  const oxygen = [], metals = [], dust = [];
  const path = sightline({ track: [{ ...point, position: [0,0,100], depositedAt: 0.0005 }] });
  integrate(path, age - exposure, exposure, oxygen, metals, dust);
  return oxygen[0] + metals[0] + dust[0];
}

export async function checkAfterglowObserver(evaluate) {
  const cases = [];
  const base = { greenRise: 0.0625, greenDecayRate: 4, greenStrength: 0, redStrength: 0,
    metalStrength: 0, delayedMetal: 0, lowFraction: 0.4, coolingTime: 0.2, depletion: 0 };
  for (const greenStrength of [2, 12, 64, 400]) {
    for (const age of [0.05, 0.2, 0.55]) for (const lens of [1, 4]) {
      for (const gain of [1, 0.125]) cases.push({ point: { ...base, greenStrength }, age, gain, lens });
    }
  }
  for (const source of [{ redStrength: 32 }, { metalStrength: 55 },
    { metalStrength: 64, delayedMetal: 64 }, { greenStrength: 12, metalStrength: 40, delayedMetal: 22 }]) {
    cases.push({ point: { ...base, ...source }, age: 0.25, gain: 1, lens: 1 });
  }

  // The metal shoulder compresses brightness only. Check the actual GPU
  // hue with the same physical mixture at very different intensities.
  for (const k of [1, 10, 100]) {
    cases.push({ point: { ...base, greenStrength: 10 * k, metalStrength: 12 * k, delayedMetal: 6 * k },
      age: 0.3, gain: 1, lens: 1 });
  }
  // Place known exposures either side of threshold. Changing background
  // changes the required light. Changing the color midpoint must not.
  const unit = meanLight({ ...base, greenStrength: 1 }, 0.2);
  // Two individually subthreshold sources in the same aperture must
  // contribute to one detection decision before any display weighting.
  const metalUnit = meanLight({ ...base, metalStrength: 1 }, 0.2);
  cases.push({ point: { ...base, greenStrength: 0.65 / unit, metalStrength: 0.65 / metalUnit },
    age: 0.2, gain: 1, lens: 1 });
  for (const gain of [1, 0.125]) for (const pointLux of [visualObserver.pointLux, 1e-8]) {
    for (const contrast of [0.38, 1, 1.62, 2, 8]) {
      const greenStrength = contrast / (unit * gain);
      cases.push({ point: { ...base, greenStrength }, age: 0.2, gain, lens: 1, pointLux });
    }
  }
  for (const test of cases) test.pointLux ??= visualObserver.pointLux;
  const data = await evaluate('(' + sampleLines + ')(' + JSON.stringify(cases) + ')');
  const { recognitionSlope, saturationRatio } = visualObserver;
  const luma = ([r,g,b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  for (const [i, { point, age, gain, pointLux }] of cases.entries()) {
    const mean = meanLight(point, age);
    const contrast = mean * gain;
    const x = mean / (pointLux / (10 * referenceLux) + 1 / gain - 1);
    const t = Math.min(1, contrast / 2);
    const detection = t * t * (3 - 2 * t);
    const retained = x / (x + saturationRatio) / (1 + x ** -recognitionSlope);
    const original = data[i][0];
    const y = luma(original);
    // A line below the emission cutoff must remain dark in every profile.
    const { signal } = promptLines(point, age - 0.0005, promptExposure(point));
    if (signal * gain <= trainDisplay.cutoff) {
      assert(data[i].every(rgb => rgb.every(value => value === 0)));
      continue;
    }
    assert(y > 0, JSON.stringify({ ...cases[i], original }));
    const tint = lineTint(point, age - 0.0005);
    for (let c = 0; c < 3; c++) {
      assert(Math.abs(original[c] / y - tint[c]) < 0.012, JSON.stringify({ ...cases[i], original, tint }));
    }
    for (const [index, color] of data[i].entries()) {
      const weight = 1 - (1 - detection) * (index / 2);
      const context = JSON.stringify({ ...cases[i], index, original, color, retained, weight, contrast });
      assert(Math.abs(luma(color) / y - weight) < 0.003, context);
      assert.equal(color[3], 0, context);
      for (let c = 0; c < 3; c++) {
        const expected = original[c] + (y - original[c]) * (1 - retained) * (index / 2);
        assert(Math.abs(color[c] - expected * weight) < 0.008 * y, context);
      }
    }
  }
}
