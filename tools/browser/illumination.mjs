// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setOpticalTestRange } from './session.mjs';

// The source is overhead, outside the camera frame. Sample the final display
// before the next animation frame clears WebGL's drawing buffer.
async function sampleIllumination() {
  const { engine } = window;
  const { magnitudeFlux, fluxIlluminance } = await import('./sky/photometry.js');
  const { glContext: gl } = engine;
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const lines = Math.floor(h / 5);
  const pixels = new Uint8Array(w * lines * 4);
  function average(y) {
    gl.readPixels(0, y, w, lines, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const rgb = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      rgb[0] += pixels[i];
      rgb[1] += pixels[i + 1];
      rgb[2] += pixels[i + 2];
    }
    return rgb.map(value => value / (w * lines));
  }

  const stride = Float64Array.BYTES_PER_ELEMENT;
  const pointer = engine._malloc(22 * stride);
  const flux = magnitudeFlux(-12);
  const position = [0, 0, 100];
  async function sample(color) {
    if (color) {
      const y = .2126*color[0]**2 + .7152*color[1]**2 + .0722*color[2]**2;
      const lux = fluxIlluminance(flux);
      const beam = color.map(c => lux * c*c / y);
      engine.HEAPF64.set([...position, flux, lux, ...color, ...position, 0, ...color, 0, ...beam], pointer / stride);
    }
    if (!engine._prototype_set_meteor_lights(pointer, color ? 1 : 0)) throw Error('Light stream unavailable');
    const present = engine.presentScene;
    return new Promise(resolve => {
      engine.presentScene = (...field) => {
        engine.presentScene = present;
        present(...field);
        resolve({ ground: average(0), sky: average(h - lines), error: gl.getError() });
      };
    });
  }
  try {
    return {
      quiet: await sample(), white: await sample([1, 1, 1]),
      green: await sample([0.5, 1, 0.65]), red: await sample([1, 0.47, 0.41]),
      blue: await sample([0.5, 0.65, 1]), gone: await sample(),
    };
  } finally {
    engine._prototype_set_meteor_lights(0, 0);
    engine._free(pointer);
  }
}

export async function checkIllumination({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 640, height: 370, deviceScaleFactor: 2, mobile: false });
  const views = [
    { shower: 'perseids', year: 2026, utc: '2026-08-13T03:00:00.000Z', lat: 33, lon: -100 },
    { shower: 'leonids-2002', utc: '2002-11-19T10:46:00.000Z', lat: 18, lon: -164 },
  ];
  const results = [];
  for (const view of views) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      ...view, elevation: 0, az: 173, alt: 7, zhr: 0, r: 2.1, panorama: 'high-tatras', fov: 96, bortle: 1,
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 80 && document.querySelector('#startup-screen').hidden");
    const samples = await evaluate('(' + sampleIllumination.toString() + ')()');
    const details = JSON.stringify(samples);
    for (const sample of Object.values(samples)) assert.equal(sample.error, 0, details);
    for (const region of ['ground', 'sky']) {
      for (const [i, color] of ['red', 'green', 'blue'].entries()) {
        const reference = samples.white[region][i];
        assert(reference > samples.quiet[region][i] + 1, details);
        assert(samples[color][region][i] > reference + 0.25, details);
        assert(Math.abs(samples.gone[region][i] - samples.quiet[region][i]) < 0.15, details);
      }
    }
    results.push(samples);
  }
  const [dark, moon] = results;
  const contrast = scene => scene.green.ground[1] / scene.green.ground[0];
  assert(contrast(dark) > contrast(moon));
  const spread = scene => Math.max(...scene.quiet.ground) - Math.min(...scene.quiet.ground);
  assert(spread(moon) > 3 && spread(dark) < 1);
}

// Read the final, dithered frame, including the stellar layer, lunar
// surface, atmosphere and glare. Compare each pixel with the same row
// outside the Moon so twilight's vertical gradient cancels out.
async function lunarHighlights(zooms) {
  const { engine } = window;
  const { glContext: gl, core } = engine;
  const moon = engine.getObj('NAME Moon');
  const direction = engine.convertFrame(core.observer, 'ICRF', 'OBSERVED', moon.getInfo('radec'));
  moon.destroy();
  engine.lookAt(direction.slice(0, 3), 0);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const pixels = new Uint8Array(64 * 64 * 4);
  const results = [];
  function brightness(x, y) {
    const i = (64 * y + x) * 4;
    return 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
  }
  for (const fov of zooms) {
    core.fov = fov * Math.PI / 180;
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    await new Promise(resolve => {
      const present = engine.presentScene;
      engine.presentScene = (...field) => {
        engine.presentScene = present;
        present(...field);
        gl.readPixels(w / 2 - 32, h / 2 - 32, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        resolve();
      };
    });
    let bright = 0, white = 0, peak = 0, centre = 0;
    const columns = new Set();
    // At wide fields the outer rows can include the foreground.
    const extent = Math.min(30, 290 / fov + 3);
    for (let y = 0; y < 64; y++) {
      if (Math.abs(y - 31.5) > extent) continue;
      const base = (brightness(1, y) + brightness(62, y)) * .5;
      for (let x = 0; x < 64; x++) {
        if (Math.abs(x - 31.5) > extent) continue;
        const value = brightness(x, y);
        if (value >= 130) bright++;
        if (value >= 250) white++;
        const excess = value - base;
        if (Math.hypot(x - 31.5, y - 31.5) < 1.5) centre = Math.max(centre, excess);
        if (excess > 6) columns.add(x);
        peak = Math.max(peak, excess);
      }
    }
    results.push({ fov, bright, white, peak, centre, span: columns.size, error: gl.getError() });
  }
  return results;
}

export async function checkLunarHighlights({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 744, deviceScaleFactor: 2, mobile: true });
  async function sample(utc, zooms) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      shower: 'leonids-2033', utc, lat: 32.78, lon: 78.96, elevation: 4500,
      az: 105, alt: 13.4, zhr: 0, r: 2.1, fov: 120, bortle: 1, twinkle: 'off', 'radiant-marker': 'off',
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 80 && document.querySelector('#startup-screen').hidden");
    await setOpticalTestRange(evaluate, zooms[0]);
    const frames = await evaluate('(' + lunarHighlights + ')(' + JSON.stringify(zooms) + ')');
    for (const frame of frames) assert.equal(frame.error, 0);
    assert(Math.abs(frames[0].peak - frames.at(-1).peak) < 3, JSON.stringify(frames));
    return frames;
  }
  const night = await sample('2033-11-17T22:56:00.000Z', [40, 120, 150, 40]);
  for (const frame of night) {
    assert(frame.peak > 170 && frame.bright > 12 && frame.white <= 45, JSON.stringify(night));
  }
  assert(night[0].centre < .6 * night[0].peak, JSON.stringify(night));
  const dusk = await sample('2033-11-23T12:10:00.000Z', [12, 25, 35, 55, 90, 140, 12]);
  for (const [index, frame] of dusk.entries()) {
    if (index && index < dusk.length - 1) assert(frame.peak < dusk[index - 1].peak + 2, JSON.stringify(dusk));
    assert(frame.peak < 75 && frame.white === 0, JSON.stringify(dusk));
    if (frame.fov <= 55) {
      assert(frame.span >= 250 / frame.fov && frame.centre < 4, JSON.stringify(dusk));
    }
  }
}

// Use nearby sky as a reference. The selected patches contain only the
// distant ridge, away from both the tree line and the sea horizon.
async function ridgeContrast(x, top) {
  const { engine } = window;
  const gl = engine.glContext;
  function sample(y) {
    const pixels = new Uint8Array(12 * 4 * 4);
    gl.readPixels(x, gl.drawingBufferHeight - y - 4, 12, 4, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const rgb = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c++) rgb[c] += pixels[i + c] / 48;
    }
    return rgb;
  }
  const present = engine.presentScene;
  return new Promise(resolve => {
    engine.presentScene = (...args) => {
      present(...args);
      engine.presentScene = present;
      resolve({ sky: sample(top - 20), ridge: sample(top), error: gl.getError() });
    };
  });
}

export async function checkDaylightRidges({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 460, height: 550, deviceScaleFactor: 2, mobile: true });
  for (const [panorama, az, alt, fov, x, y] of [
    ['atlantic-cliffs', 43.17402, 4.599991, 56.880668, 543, 604],
    ['high-tatras', 165, 6, 65, 665, 644],
  ]) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      shower: 'leonids-2033', utc: '2033-11-17T06:56:00.000Z', lat: -4.555464, lon: 61.528348,
      elevation: 0, az, alt, fov, panorama, zhr: 0, r: 2.3, twinkle: 'off', 'radiant-marker': 'off',
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 80 && document.querySelector('#startup-screen').hidden");
    const result = await evaluate('(' + ridgeContrast + ')(' + x + ',' + y + ')');
    assert.equal(result.error, 0);
    assert(result.ridge.every((channel, i) => channel > 40 && channel < result.sky[i] - 6),
      panorama + ' ' + JSON.stringify(result));
  }
}

// In this framing the old first mesh ring (sin altitude = 1/12)
// crosses row 516. Average small strips to suppress final display dither.
// Require a real colour transition without a sharp change in its slope.
function sampleTwilight() {
  const { engine } = window;
  const gl = engine.glContext;
  const present = engine.presentScene;
  return new Promise(resolve => {
    engine.presentScene = (...args) => {
      engine.presentScene = present;
      present(...args);
      const pixels = new Uint8Array(48 * 11 * 4);
      gl.readPixels(436, 1100 - 522, 48, 11, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      function mean(start) {
        const rgb = [0, 0, 0];
        for (let i = start * 48; i < (start + 3) * 48; ++i) {
          for (let c = 0; c < 3; ++c) rgb[c] += pixels[4*i+c] / 144;
        }
        return rgb;
      }
      resolve({ rows: [mean(0), mean(4), mean(8)], error: gl.getError(),
        size: [gl.drawingBufferWidth, gl.drawingBufferHeight] });
    };
  });
}

export async function checkTwilightGradient({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 460, height: 550, deviceScaleFactor: 2, mobile: true });
  for (const time of ['20:12.954', '32:13.388']) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      shower: 'leonids-2033', utc: '2033-11-18T00:' + time + 'Z', lat: 6.592824, lon: 68.888285,
      elevation: 0, az: 107.718391, alt: .936258, fov: 97.55772, panorama: 'high-tatras',
      zhr: 0, r: 2.3, twinkle: 'off', 'radiant-marker': 'off',
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 60 && document.querySelector('#startup-screen').hidden");
    const { rows, size, error } = await evaluate('(' + sampleTwilight + ')()');
    assert.equal(error, 0);
    assert.deepEqual(size, [920, 1100]);
    const [a, b, c] = rows;
    const contrast = Math.hypot(...a.map((x, i) => x - c[i]));
    const bend = Math.hypot(...a.map((x, i) => x + c[i] - 2*b[i]));
    assert(contrast > 5 && bend < 0.3 * contrast, JSON.stringify({ time, contrast, bend }));
  }
}

// Compare the rendered silhouette with the mask used to place a radiant.
// These two rays straddle the sea-level ridge in the Venus regression view.
async function sampleRidge() {
  const { engine } = window;
  const { glContext: gl } = engine;
  const samples = [];
  const az = 106.062391 * Math.PI / 180;
  for (const altitude of [-0.4, 0.5]) {
    const h = altitude * Math.PI / 180;
    const n = Math.cos(az) * Math.cos(h), e = Math.sin(az) * Math.cos(h), z = Math.sin(h);
    const blocked = Boolean(engine._prototype_terrain_blocked(az, z));
    engine.lookAt([n, e, z], 0);
    await new Promise(requestAnimationFrame);
    const present = engine.presentScene;
    const pixels = new Uint8Array(8 * 8 * 4);
    await new Promise(resolve => {
      engine.presentScene = (...args) => {
        engine.presentScene = present;
        present(...args);
        gl.readPixels(gl.drawingBufferWidth / 2 - 4, gl.drawingBufferHeight / 2 - 4,
          8, 8, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        resolve();
      };
    });
    const red = pixels.filter((_, i) => i % 4 === 0).reduce((a, b) => a + b) / 64;
    samples.push({ altitude, blocked, red });
  }
  return samples;
}

// Isolate direct light before the sky and terrain are composited. A wider
// glare footprint cannot make a planet visible through the Earth.
async function venusAtHorizon() {
  const { engine } = window;
  const { core, glContext: gl } = engine;
  const { observer } = core;
  const venus = engine.getObj('NAME Venus');
  const direction = engine.convertFrame(observer, 'ICRF', 'OBSERVED', venus.getInfo('radec', observer));
  venus.destroy();
  engine.lookAt(direction.slice(0, 3), 0);
  const samples = [];
  const side = 12, pixels = new Float32Array(side * side * 4);
  for (const degrees of [40.220357, 24.07, 23.96, 12]) {
    core.fov = degrees * Math.PI / 180;
    await new Promise(requestAnimationFrame);
    const composite = engine.compositeSky;
    await new Promise(resolve => {
      engine.compositeSky = (...args) => {
        engine.compositeSky = composite;
        gl.readPixels((gl.drawingBufferWidth - side) / 2, (gl.drawingBufferHeight - side) / 2,
          side, side, gl.RGBA, gl.FLOAT, pixels);
        composite(...args);
        resolve();
      };
    });
    let peak = 0;
    for (let i = 0; i < pixels.length; i += 4)
      peak = Math.max(peak, pixels[i] + pixels[i + 1] + pixels[i + 2]);
    samples.push({ degrees, peak });
  }
  return { samples, error: gl.getError() };
}

export async function checkHorizonVisibility({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 744, deviceScaleFactor: 2, mobile: true });
  for (const elevation of [0, 4500]) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      shower: 'leonids-2033', utc: '2033-11-17T00:14:04.759Z', lat: 32.78, lon: 78.96,
      elevation, az: 106.062391, alt: -2.534091, fov: 45, panorama: 'high-tatras',
      zhr: 0, r: 2.3, twinkle: 'off', 'radiant-marker': 'off',
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 60 && document.querySelector('#startup-screen').hidden");
    await setOpticalTestRange(evaluate, 12);
    const ridge = await evaluate('(' + sampleRidge + ')()');
    for (const { altitude, blocked, red } of ridge) {
      assert.equal(blocked, !elevation && altitude < 0, JSON.stringify(ridge));
      assert.ok(blocked ? red < 30 : red > 80, JSON.stringify(ridge));
    }
    const result = await evaluate('(' + venusAtHorizon + ')()');
    assert.equal(result.error, 0);
    for (const { degrees, peak } of result.samples)
      assert.equal(peak > 0.01, elevation > 0, JSON.stringify({ elevation, degrees, peak }));
  }
}

// Read the centre of the final display with the actual adapting field.
// The Sun is outside this patch even in the post-sunrise clipping case.
function zenithHighlight() {
  const { engine } = window;
  const gl = engine.glContext;
  const side = 64;
  const pixels = new Uint8Array(side * side * 4);
  const linear = c => c < 11 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4;
  return new Promise(resolve => {
    const present = engine.presentScene;
    engine.presentScene = (...args) => {
      engine.presentScene = present;
      present(...args);
      gl.readPixels((gl.drawingBufferWidth - side) / 2, (gl.drawingBufferHeight - side) / 2,
        side, side, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let light = 0, maximum = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        light += .2126 * linear(pixels[i]) + .7152 * linear(pixels[i+1]) + .0722 * linear(pixels[i+2]);
        maximum = Math.max(maximum, pixels[i], pixels[i+1], pixels[i+2]);
      }
      resolve({ y: light / (side * side), maximum, error: gl.getError() });
    };
  });
}

export async function checkSkyHighlights({ site, send, openWithLanguage, waitFor, evaluate }) {
  await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 682, deviceScaleFactor: 3, mobile: true });
  for (const [time, expected] of [['01:15', .547], ['01:35', .586], ['13:00', .588]]) {
    const url = new URL(site);
    url.hash = new URLSearchParams({
      shower: 'leonids-2033', utc: '2033-11-18T' + time + ':00.000Z', lat: 6.592824, lon: 68.888285,
      elevation: 0, az: 0, alt: 90, fov: 185, panorama: 'guereins', zhr: 0, r: 2.3,
      twinkle: 'off', 'radiant-marker': 'off',
    });
    await openWithLanguage(url, 'en');
    await waitFor("renderedFrames > 50 && document.querySelector('#startup-screen').hidden");
    await setOpticalTestRange(evaluate, 194);
    const sample = await evaluate('(' + zenithHighlight + ')()');
    assert.equal(sample.error, 0);
    assert(sample.maximum < 255 && Math.abs(sample.y - expected) < .01, JSON.stringify({ time, sample }));
  }
}
