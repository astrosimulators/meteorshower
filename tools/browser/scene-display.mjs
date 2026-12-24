// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { linear } from '../../site/sky/meteor-optics.js';

// Exercise the actual scene target and shader, independently of sky adaptation.
async function measureDisplay() {
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  const display = createSceneDisplay(gl);
  display.setAppearance(visualObserver);

  function ramp(width, height, sample = y => [y, y, y]) {
    canvas.width = width;
    canvas.height = height;
    display.begin();
    gl.enable(gl.SCISSOR_TEST);
    for (let x = 0; x < width; x++) {
      const i = Math.round(255 * x / (width - 1));
      gl.scissor(x, 0, 1, height);
      gl.clearColor(...sample(i / 255, x), 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.disable(gl.SCISSOR_TEST);
    display.present();
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return Array.from({ length: width }, (_, x) => {
      const sum = [0, 0, 0];
      for (let y = 0; y < height; y++) {
        const offset = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) sum[c] += pixels[offset + c];
      }
      return sum.map(value => value / height);
    });
  }

  // Send the same scene through the point, diffuse, and overlay inputs.
  // Components are exactly representable as half floats. Adding them in
  // any order must leave identical highlights and chromatic adaptation.
  function splitSource(r, g, b) {
    const a = [0.8125, 0.5, 0.125], dim = [0.015625, 0.0625, 0.03125];
    const black = [0, 0, 0], sum = a.map((x, i) => x + dim[i]);
    const frame = (source, sky, line) => {
      const overlay = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, overlay);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, 1, 0, gl.RGBA, gl.FLOAT, Float32Array.of(...line, 1));
      display.beginAtmosphere();
      gl.clearColor(...sky, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      display.begin();
      gl.clearColor(...source, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      display.compositeSky(overlay);
      display.present(r, g, b);
      const out = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      gl.deleteTexture(overlay);
      return [...out];
    };
    return [frame(sum, black, black), frame(black, sum, black), frame(black, black, sum),
      frame(a, black, dim), frame(dim, a, black), frame(black, dim, a)];
  }

  const color = ramp(256, 128);
  const resized = ramp(17, 32);
  canvas.width = canvas.height = 1;
  const split = [splitSource(0, 0, 0), splitSource(0.3, 0.2, 0.1)];
  // Vary one channel across white while keeping scene luminance fixed.
  // The other channels have distinct values to catch hue rotations.
  const weights = [0.2126, 0.7152, 0.0722];
  const highlights = [[1, 0, -.8], [-2.52, 1, 0], [-.9, 0, 1]].map((axis, peak) => {
    const other = axis.indexOf(0);
    axis[other] = -axis.reduce((sum, x, i) => sum + x * weights[i], 0) / weights[other];
    const y = peak === 1 ? .78 : .55;
    const level = peak === 1 ? .9375 : .55;
    const samples = ramp(13, 256, (_, i) => axis.map(d =>
      level / 2 ** visualObserver.sceneStops * (1 + d * (.84 + .02 * i - y) / y)));
    return { axis, samples };
  });
  display.dispose();
  return { color, resized, split, highlights, error: gl.getError() };
}

export async function checkSceneDisplay(evaluate) {
  const { color, resized, split, highlights, error } = await evaluate('(' + measureDisplay + ')()');
  assert.equal(error, 0);
  for (const [first, ...others] of split) {
    assert(first[0] > first[1] && first[1] > first[2]);
    for (const composite of others) assert.deepEqual(composite, first);
  }
  assert.notDeepEqual(split[0][0], split[1][0]);
  for (const [peak, { axis, samples }] of highlights.entries()) {
    let last = 0;
    const values = samples.map(row => row.map(v => linear(v / 255)));
    const luminance = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
    const reference = luminance(values[0]);
    for (const rgb of values) {
      const y = luminance(rgb);
      assert(Math.abs(y - reference) < .002, 'Highlight changed luminance');
      assert(rgb[peak] > last && rgb[peak] < 1, 'Colour ramp flattened or reversed');
      last = rgb[peak];
      for (let c = 0; c < 3; c++)
        assert(Math.abs(rgb[c] - y - (last - y) * axis[c]) < .005, 'Highlight changed hue');
    }
    if (peak !== 1) assert(Math.abs(values[3][peak] - .90) < .002);
  }
  await checkLineResponse(evaluate);
  await checkGlare(evaluate);
  const direct = await evaluate('(' + measureDirectVisibility + ')()');
  assert.equal(direct.error, 0);
  assert.equal(direct.failures, 0, JSON.stringify(direct));
  assert(direct.inside > 0 && direct.outside > 0 && direct.edge > 0);
  const limb = await evaluate('(' + measureHorizon + ')()');
  assert.equal(limb.error, 0);
  assert.deepEqual(limb.night, limb.after, 'Previous sunlight leaked into night');
  assert(limb.lowerChanges > 0, 'Missing signed horizon');
  assert.equal(limb.upperChanges, 0, 'Signed horizon crossed the horizontal');
  assert.deepEqual(limb.day, limb.repeat, 'Camera motion changed the cached field');
  assert(limb.seam < .01, 'Saturated sky changes abruptly behind translucent terrain');
  for (const ramp of [color, resized]) {
    assert.deepEqual(ramp[0], [0, 0, 0]);
    for (let x = 1; x < ramp.length; x++) {
      const [red, green, blue] = ramp[x];
      assert(red > ramp[x - 1][0] - 0.05, 'Highlight reversal at ' + x);
      assert(red === green && green === blue, 'Neutral hue at ' + x);
    }
    // Independent evaluation of the scalar SDR shoulder at a unit input.
    const x = (2 ** 0.30 - 0.60) / 6;
    const expected = 1 - 0.16 * (1 - x) ** 2 / (0.40 + 5.2 * x);
    assert(Math.abs(linear(ramp.at(-1)[0] / 255) - expected) < 0.003);
  }
  assert(Math.abs(linear(color[32][0] / 255) / (32/255) - 2 ** 0.30) < 0.005);
}

// Read the existing composite target before the SDR lift. Every row sees
// the same line on a different sky, with visibility already accounted for.
async function measureLines(tints, levels, backgrounds) {
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const canvas = document.createElement('canvas');
  canvas.width = tints.length * levels.length;
  canvas.height = backgrounds.length;
  const gl = canvas.getContext('webgl2', { antialias: false });
  const input = tints.flatMap(([r, g, b, alpha]) => levels.flatMap(level =>
    [r * level, g * level, b * level, alpha]));
  const lines = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, lines);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, canvas.width, canvas.height, 0, gl.RGBA,
    gl.FLOAT, new Float32Array(backgrounds.flatMap(() => input)));
  const results = [];
  const display = createSceneDisplay(gl);
  for (const eyeWeight of [1, 0, 0.5, 1]) {
    display.setAppearance({ ...visualObserver, eyeWeight });
    display.beginAtmosphere();
    gl.enable(gl.SCISSOR_TEST);
    backgrounds.forEach((code, y) => {
      gl.scissor(0, y, canvas.width, 1);
      const level = ((code / 255 + 0.055) / 1.055) ** 2.4;
      gl.clearColor(level, level, level, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    });
    gl.disable(gl.SCISSOR_TEST);
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(lines);
    const pixels = new Float32Array(input.length * backgrounds.length);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.FLOAT, pixels);
    results.push({ eyeWeight, pixels: Array.from(pixels) });
  }
  display.dispose();
  gl.deleteTexture(lines);
  if (gl.getError()) throw Error('Observer composite readback failed');
  return results;
}

async function checkLineResponse(evaluate) {
  // Alpha must never alter the color or light of an adapted source.
  const tints = [[0.05, 1, 0.15, 0], [1, 0.55, 0.22, 0], [0.37, 0.65, 1, 0], [1, 1, 1, 0],
    [0.05, 1, 0.15, 1], [0.5, 0.9, 0.25, 0.45]];
  const levels = [0, 0.001, 0.005, 0.02, 0.055, 0.16, 0.45];
  const backgrounds = [20, 54, 110, 166];
  const args = [tints, levels, backgrounds].map(arg => JSON.stringify(arg)).join(',');
  const runs = await evaluate('(' + measureLines + ')(' + args + ')');
  assert.deepEqual(runs.at(-1), runs[0]);
  for (const { pixels } of runs) {
    let offset = 0;
    for (const sky of backgrounds) for (const tint of tints) for (const level of levels) {
      for (const component of tint.slice(0, 3)) {
        const signal = level * component;
        const expected = linear(sky / 255) + signal;
        assert(Math.abs(pixels[offset++] - expected) <= 0.002 * expected, 'Nonlinear sky composite');
      }
      offset++;
    }
  }
}

// Measure the actual linear kernel before tone mapping, then feed its disk
// descriptors through the production compositor, including a nonzero offset.
async function measureGlare() {
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { createProgram } = await import('./webgl-program.js');
  const { createRenderTarget } = await import('./webgl-target.js');
  const { glare } = await import('./sky/glare.js');
  const canvas = document.createElement('canvas');
  const n = canvas.width = canvas.height = 256;
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
    throw Error('HDR test requires a renderable floating-point texture');
  const target = createRenderTarget(gl, gl.RGBA16F);
  const program = createProgram(gl, `#version 300 es
    void main() {
      gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
    }`, `#version 300 es
    precision highp float;
    ${glare}
    out vec4 color;
    uniform vec3 footprint;
    void main() {
      vec2 d = (gl_FragCoord.xy - footprint.xy) / footprint.z;
      color = vec4(opticalGlare(d, vec3(1, 0, 1), vec3(0, 1, 1)), 0.0);
    }`);
  target.bind();
  gl.useProgram(program);
  const shape = gl.getUniformLocation(program, 'footprint');
  const pixels = new Float32Array(4 * n * n);
  const energy = [];
  for (const radius of [24, 60, 120]) {
    for (const phase of [0, 0.25, 0.5]) {
      gl.uniform3f(shape, 128 + phase, 128 + phase, radius);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, pixels);
      const sum = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4)
        for (let c = 0; c < 3; c++) sum[c] += pixels[i + c];
      energy.push(sum.map(v => v / (Math.PI * radius * radius)));
    }
  }
  gl.deleteProgram(program);
  target.dispose();
  const display = createSceneDisplay(gl);
  const disks = new Float32Array([0, 0, 0, 0,
    64.5, 128.5, 1 / 56, 2, 1, 1, 1, 0, 1, 0, 0, 0,
    192.5, 128.5, 1 / 56, 2, 1, 0.65, 0.3, 0, 1, 0, 0, 0]);
  function row(sky, count) {
    display.beginAtmosphere();
    const y = ((sky + 0.055) / 1.055) ** 2.4;
    gl.clearColor(y, y, y, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(null, disks, 4, count);
    display.present();
    const values = new Uint8Array(4 * n);
    gl.readPixels(0, 128, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, values);
    return Array.from({ length: n }, (_, i) => Array.from(values.slice(4 * i, 4 * i + 3)));
  }
  const rows = [row(0.10, 2), row(0.70, 1), row(0.10, 0)];
  // The illuminated disk supplies the central core. Isolate its broad
  // wing and check angular contrast without changing a second source.
  disks[11] = 1;
  rows.push(row(0.10, 2));
  disks.set([.2, .8, 100, .16], 12);
  rows.push(row(0.10, 2));
  display.dispose();
  return { energy, rows, error: gl.getError() };
}

async function checkGlare(evaluate) {
  const { energy, rows, error } = await evaluate('(' + measureGlare + ')()');
  assert.equal(error, 0);
  for (const [core, wing, both] of energy) {
    assert(Math.abs(both / 0.069264 - 1) < 0.01, JSON.stringify(energy));
    assert(Math.abs(core / (core + wing) - 0.30) < 0.01);
  }
  const [night, day, clear, unmasked, masked] = rows;
  assert.deepEqual(masked.slice(128), unmasked.slice(128));
  assert.deepEqual(masked[64], unmasked[64]);
  assert(masked[80][0] < unmasked[80][0] - 10);
  assert.deepEqual(masked[121], clear[121]);
  for (const row of [night, day]) {
    const profile = row.slice(64, 121).map(rgb => rgb[0]);
    assert.equal(profile[0], 255);
    assert(profile[8] < 255 && profile[12] < 250 && profile[12] > profile[24], JSON.stringify(profile));
    assert(profile.every((v, i) => !i || v <= profile[i - 1] + 1));
    assert(Math.abs(profile.at(-1) - row[0][0]) <= 1);
  }
  const [r, g, b] = night[204];
  assert(r > g && g > b);
  assert(Math.abs(day[192][0] - day[0][0]) <= 1);
  assert(clear.every(rgb => rgb.every(value => Math.abs(value - clear[0][0]) <= 1)));
}


// The same texture is sampled at several pointings, then disabled. A
// nonzero pitch would obscure the horizontal, so use yaw only for this test.
async function measureHorizon() {
  const { visualObserver } = await import('./sky/appearance.js');
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 128;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  const display = createSceneDisplay(gl);
  const data = new Float32Array(32 + 4 * 4 * 4);
  // Camera Y points up in the local frame, view -Z faces north.
  data.set([0, 0, -1, 1, 0, 0, 0, 1, 0, 1, 4, .02, .01, 1, 1, 1/12, .01, -.02]);
  for (let i = 32; i < data.length; i += 4) data.set([.08, .06, .04, 1], i);
  function frame(active) {
    display.beginAtmosphere();
    gl.clearColor(.65, .30, .17, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(null, data, 0, 0, active ? 32 : 0, 1, 4, 4, 0);
    display.present(1, 1, 1);
    const bytes = new Uint8Array(128 * 4);
    gl.readPixels(0, 0, 1, 128, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return Array.from(bytes);
  }
  const night = frame(false), day = frame(true);
  data.set([1, 0, 0, 0, 0, 1]);
  frame(true);
  data.set([0, 0, -1, 1, 0, 0]);
  const repeat = frame(true), after = frame(false);

  // At high zoom even adjacent rows either side of level must agree
  // before tone mapping. A clipped sunset can look continuous in the
  // final display but split into two colours through a translucent tree.
  data[10] = 512;
  let seam = 0;
  let reference;
  for (const sceneStops of [-2, 0, 2]) {
    display.setAppearance({ ...visualObserver, sceneStops });
    display.beginAtmosphere();
    gl.clearColor(3, .45, .12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(null, data, 0, 0, 32, 1, 4, 4, 0);
    const pair = new Float32Array(8);
    gl.readPixels(0, 63, 1, 2, gl.RGBA, gl.FLOAT, pair);
    seam = Math.max(seam, ...[0, 1, 2].map(i => Math.abs(pair[i] - pair[i + 4])));
    const field = new Float32Array(128 * 4);
    gl.readPixels(0, 0, 1, 128, gl.RGBA, gl.FLOAT, field);
    if (reference && field.some((x, i) => x !== reference[i]))
      throw Error('Display gain changed scene reconstruction');
    reference = field;
    display.present(1, 1, 1);
  }
  const changes = night.map((v, i) => Number(v !== day[i]));
  const count = a => a.reduce((sum, x) => sum + x, 0);
  display.dispose();
  return { night, day, repeat, after, seam, error: gl.getError(),
    lowerChanges: count(changes.slice(0, 256)), upperChanges: count(changes.slice(256)) };
}

// Red traces light already rendered (disks, stars, heads, galaxy), green
// traces the overlay (trails, trains), blue traces atmospheric radiance.
// Tilt the camera through the limb, including a field narrower than its dip.
async function measureDirectVisibility() {
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const canvas = document.createElement('canvas');
  const n = canvas.height = 129;
  canvas.width = 1;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  const display = createSceneDisplay(gl);
  const overlay = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, overlay);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  const lines = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) lines[4*i + 1] = 0.5;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, n, 0, gl.RGBA, gl.FLOAT, lines);
  const out = new Float32Array(n * 4);
  const view = new Float32Array(18 + 12);
  const degree = Math.PI / 180;
  let inside = 0, outside = 0, edge = 0, failures = 0;
  for (const dip of [0.038, 0.93, 2.0, 2.87]) {
    for (const fov of [0.1, 2, 9, 24, 40, 90, 150, 194]) {
      const h = -dip * degree;
      const s = Math.sin(h), c = Math.cos(h);
      const lens = 0.5 / Math.tan(fov * degree / 4);
      view.set([0,-s,-c, 1,0,0, 0,c,-s, lens*n,lens]);
      view[17] = s;
      display.beginAtmosphere();
      gl.clearColor(0, 0, 0.125, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      display.begin();
      gl.clearColor(0.5, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      display.compositeSky(overlay, view, 0, 0, 0, 0, 0, 0, 0);
      gl.readPixels(0, 0, 1, n, gl.RGBA, gl.FLOAT, out);
      for (let i = 0; i < n; i++) {
        const delta = 2 * Math.atan(((i + 0.5) / n - 0.5) / lens);
        const height = Math.sin(h + delta) - s;
        const expected = i === (n - 1) / 2 ? 0.25 : height > 0 ? 0.5 : 0;
        if (expected === 0) outside++;
        else if (expected === 0.5) inside++;
        else edge++;
        if (Math.abs(out[4*i] - expected) > 0.002 ||
            Math.abs(out[4*i+1] - expected) > 0.002 || out[4*i+2] !== 0.125) failures++;
      }
      // The diffuse background stays smooth across the Earth edge,
      // even where the direct overlay stops and glare spreads past it.
      view.set([.5, n / 2, .05, .25, 1, 0, 0, 1, 1, 0, 0, 0], 18);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      display.compositeSky(overlay, view, 18, 1, 0, 0, 0, 0, 0);
      gl.readPixels(0, 0, 1, n, gl.RGBA, gl.FLOAT, out);
      const right = (n + 3) * 2, left = (n - 5) * 2;
      if (out[right+2] !== .125 || out[right+1] !== .5 || out[left+2] !== .125
          || out[left+1] !== 0 || !(out[left] > 0)) failures++;
    }
  }
  gl.deleteTexture(overlay);
  display.dispose();
  return { failures, inside, outside, edge, error: gl.getError() };
}
