// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setOpticalTestRange } from './session.mjs';
import { readFile } from 'node:fs/promises';

// Render both point layouts at the same pixel phase over a uniform sky.
async function renderProfiles(source, moving) {
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const canvas = document.createElement('canvas');
  const side = 192; // Leave room for the full 40-pixel reference profile.
  canvas.width = canvas.height = side;
  const gl = canvas.getContext('webgl2', { antialias: false });
  const display = createSceneDisplay(gl);
  display.setAppearance(visualObserver);
  const program = gl.createProgram();
  for (const stage of ['VERTEX_SHADER', 'FRAGMENT_SHADER']) {
    const shader = gl.createShader(gl[stage]);
    const layout = moving ? '#define MOTION 1\n' : '#define STAR 1\n';
    gl.shaderSource(shader, '#define ' + stage + '\n#define STELLAR 1\n' + layout + source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.vertexAttrib2f(gl.getAttribLocation(program, 'a_pos'), 0, 0);
  const size = gl.getAttribLocation(program, 'a_size');
  gl.vertexAttrib1f(size, moving ? 10 : 10 * 256);
  gl.vertexAttrib4f(gl.getAttribLocation(program, 'a_color'), 1, 1, 1, 1);
  gl.uniform4f(gl.getUniformLocation(program, 'u_color'), 1, 1, 1, 1);
  const time = gl.getUniformLocation(program, 'u_spike_time');
  const optics = gl.getAttribLocation(program, moving ? 'a_motion' : 'a_star_optics');
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
  const pixels = new Uint8Array(side * side * 4);
  const light = new Float32Array(pixels.length);
  const linear = Array.from({ length: 256 }, (_, i) => {
    const v = i / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const excess = i => 0.2126 * light[i] + 0.7152 * light[i + 1] + 0.0722 * light[i + 2] - light[0];
  function draw(a, b, sky = 20, seconds = -1) {
    display.beginAtmosphere();
    gl.clearColor(linear[sky], linear[sky], linear[sky], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.begin();
    gl.useProgram(program);
    if (!moving) gl.uniform1f(time, seconds);
    gl.vertexAttrib2f(optics, a, b);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.readPixels(0, 0, side, side, gl.RGBA, gl.FLOAT, light);
    // Optical footprint thresholds use code values. Measure integrated
    // energy independently, before final exposure and gamut compression.
    for (let i = 0; i < light.length; i++) {
      pixels[i] = Math.min(255, Math.round(255 * (1.055 * light[i] ** (1/2.4) - 0.055)));
    }
    if (gl.getError()) throw Error('Point profile readback failed');
  }
  function measure(...args) {
    draw(...args);
    let light = 0, outer = 0, core = 0, xMoment = 0, xx = 0, yy = 0, xy = 0;
    // Angular harmonics distinguish a different ray count from a rotated cross.
    const orders = moving ? [] : [3, 4, 5, 6, 7].map(n => ({ n, cos: 0, sin: 0 }));
    let wings = 0, tipSquared = 0;
    for (let i = 0; i < side * side; i++) {
      const x = i % side + 0.5 - side / 2;
      const y = side / 2 - Math.floor(i / side) - 0.5;
      const value = excess(4 * i);
      light += value;
      const r2 = x * x + y * y;
      if (r2 > 100) outer += value;
      // A narrow ray can extend far without contributing much halo light.
      if (pixels[4 * i] - pixels[0] >= 10) tipSquared = Math.max(tipSquared, r2);
      if (!moving && r2 > 25 && r2 < 196) {
        wings += value;
        const angle = Math.atan2(y, x);
        for (const o of orders) {
          o.cos += value * Math.cos(o.n * angle);
          o.sin += value * Math.sin(o.n * angle);
        }
      }
      xMoment += value * x;
      if (value > 0.5) core++;
      const weight = Math.max(value - 0.25, 0);
      xx += weight * x * x;
      yy += weight * y * y;
      xy += weight * x * y;
    }
    const profile = { light, core, halo: outer / light, centerX: xMoment / light, xx, yy, xy };
    if (!moving) {
      profile.tip = Math.sqrt(tipSquared);
      const strengths = orders.map(o => Math.hypot(o.cos, o.sin) / wings);
      profile.strength = Math.max(...strengths);
      const dominant = orders[strengths.indexOf(profile.strength)];
      profile.rays = dominant.n;
      profile.phase = Math.atan2(dominant.sin, dominant.cos);
    }
    return profile;
  }
  // Same reference V across the catalog and flight color range. Compare
  // background-subtracted light over the whole footprint, including wings.
  function photometry() {
    const color = gl.getAttribLocation(program, 'a_color');
    const pos = gl.getAttribLocation(program, 'a_pos');
    const samples = [];
    for (const tint of [[1, 1, 1], [0.60, 0.71, 1], [1, 0.78, 0.52], [0.56, 1, 0.69]]) {
      gl.vertexAttrib4f(color, ...tint, 1);
      for (const radius of [0.55, 1, 1.35, 1.7, 2.1, 2.4, 3, 4, 5, 6, 8, 10, 20]) {
        gl.vertexAttrib1f(size, moving ? radius : Math.round(radius * 256));
        const phases = [], peaks = [];
        // Include the corner, edge and center of a pixel as well as an intermediate position.
        for (const [x, y] of [[0, 0], [0, 0.5], [0.25, 0.25], [0.5, 0.5]]) {
          gl.vertexAttrib2f(pos, 2 * x / side, 2 * y / side);
          draw(moving ? 2 : 72 / 127, 0);
          let light = 0, peak = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            light += excess(i);
            const code = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
            peak = Math.max(peak, code - 20);
          }
          phases.push(light / (radius * radius));
          peaks.push(peak);
        }
        samples.push({ radius, tint, phases, peaks });
      }
    }
    gl.vertexAttrib2f(pos, 0, 0);
    gl.vertexAttrib4f(color, 1, 1, 1, 1);
    return samples;
  }
  const calibration = photometry();
  gl.vertexAttrib1f(size, moving ? 10 : 10 * 256);
  if (!moving) {
    const seeds = [-113, -89, -63, -57, -29, -2, 15, 20, 48, 55, 72, 103];
    // At a common visibility threshold, the first gap measures the halo
    // between rays and the last lit pixel measures the longest ray.
    function footprint() {
      let gap = Infinity, tip = 0;
      const peaks = Array(7).fill(0);
      for (let i = 0; i < side * side; i++) {
        const x = i % side + 0.5 - side / 2;
        const y = Math.floor(i / side) + 0.5 - side / 2;
        const radius = Math.hypot(x, y);
        const level = pixels[4 * i] - pixels[0];
        if (level < 10) gap = Math.min(gap, radius);
        else tip = Math.max(tip, radius);
        // Check the fade along the brightest ridge, including its shoulder.
        const step = (Math.round(radius) - 12) / 3;
        if (Number.isInteger(step) && step >= 0 && step < peaks.length) {
          peaks[step] = Math.max(peaks[step], level);
        }
      }
      return { gap, tip, peaks };
    }
    gl.vertexAttrib1f(size, 40 * 256);
    const taper = seeds.flatMap(seed => [-1, 0.4, 1.2].map(time => {
      draw(seed / 127, 0, 20, time);
      return footprint();
    }));
    gl.vertexAttrib1f(size, 10 * 256);
    const star = (twinkle, sky = 20, t = -1) => measure(72 / 127, twinkle, sky, t);
    return {
      calibration, taper, still: star(0), adapted: star(0, 80), bright: star(0.15), dim: star(-0.15),
      patterns: seeds.map(k => measure(k / 127, 0)),
      animation: [0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 64].map(t => star(0, 20, t)),
    };
  }
  const profiles = [measure(0, 0), measure(2, 0), measure(0, 2),
    measure(2, 2), measure(2, -2), measure(-2, 0)];
  // Sample the falloff in display codes over the reference background.
  // A bright inner disc can have the right integral and still end abruptly.
  gl.vertexAttrib1f(size, 40);
  draw(0, 0);
  const center = (side / 2) * side + side / 2;
  const level = x => pixels[4 * (center + x)] - pixels[0];
  const wing = [14, 21, 28, 35, 42, 49, 56, 63].map(level);
  const extent = Array.from({ length: side / 2 }, (_, x) => level(x)).findIndex(v => v < 10);
  const brightSky = [20, 44, 66, 90].map(sky => measure(0, 0, sky));
  return { calibration, profiles, wing, extent, brightSky };
}

export async function checkPointOptics(evaluate) {
  const read = name => readFile(new URL('../../engine/data/shaders/' + name + '.glsl', import.meta.url), 'utf8');
  const source = (await read('points')).replace('#includes "scene_light.glsl"', await read('scene_light'));
  const render = moving => evaluate(`(${renderProfiles})(${JSON.stringify(source)}, ${moving})`);
  const { still: star, adapted, bright, dim, patterns, animation, taper, calibration } = await render(false);
  const heads = await render(true);
  const [still, horizontal, vertical, down, up, reverse] = heads.profiles;
  const moving = [horizontal, vertical, down, up, reverse];
  const details = JSON.stringify({ star, adapted, bright, dim, still, moving });
  for (const series of [calibration, heads.calibration]) {
    for (const [i, sample] of series.entries()) {
      const { radius, phases, peaks } = sample;
      assert(phases.every(light => Math.abs(light / 0.273 - 1) < 0.08), JSON.stringify(sample));
      if (radius > 2.1) continue;
      // Pixel placement should neither cause large flashes nor reverse this faint brightness ladder.
      assert(Math.min(...peaks) > 0.83 * Math.max(...peaks), JSON.stringify(sample));
      const prev = series[i - 1];
      if (prev && prev.radius < radius) assert(Math.min(...peaks) > Math.max(...prev.peaks), JSON.stringify(sample));
    }
  }
  for (const p of [still, ...moving, ...patterns, ...animation]) {
    assert(Math.abs(p.light / star.light - 1) < 0.03 && p.core >= 10 && p.core <= 16, JSON.stringify(p));
    if (p.tip !== undefined) assert(p.halo < 0.001 && p.tip <= 8.5, JSON.stringify(p));
    else assert(p.halo > 0.012 && p.halo < 0.021, JSON.stringify(p));
  }
  const { wing } = heads;
  assert(heads.extent >= 35 && heads.extent <= 37, JSON.stringify(heads.extent));
  assert(wing[3] >= 6 && wing[4] >= 2 && wing.at(-1) <= 1, JSON.stringify(wing));
  for (let i = 1; i < wing.length; i++) {
    // The last few samples can quantize to the same single display step.
    assert(wing[i] <= wing[i - 1] && (wing[i] < wing[i - 1] || wing[i] <= 1), JSON.stringify(wing));
    if (i > 1) assert(wing[i - 1] - wing[i] <= wing[i - 2] - wing[i - 1] + 1, JSON.stringify(wing));
  }
  // At fixed radius a brighter sky can bury a wing, but cannot create
  // extra light. Real observations also reduce the input radius.
  assert(adapted.tip < star.tip && Math.abs(adapted.light / star.light - 1) < 0.06, details);
  for (const sample of heads.brightSky) {
    const dark = heads.brightSky[0];
    assert(Math.abs(sample.light / dark.light - 1) < 0.06 && sample.core <= dark.core * 1.03,
      JSON.stringify(heads.brightSky));
  }
  assert(new Set(patterns.filter(p => p.strength > 0.08).map(p => p.rays)).size >= 4);
  for (const { gap, tip, peaks } of taper) {
    assert(gap >= 27 && gap <= 28 && tip > gap && tip <= 33, JSON.stringify({ gap, tip }));
    const drops = peaks.slice(1).map((level, i) => peaks[i] - level);
    assert(drops.every(d => d >= 9 && d <= 36), JSON.stringify(peaks));
  }
  // Hold scintillation at zero to isolate shape changes from brightness.
  const first = animation[0], wrap = animation.at(-1);
  assert(new Set(animation.map(p => p.rays)).size >= 3);
  assert(animation.some(p => p.rays === first.rays && Math.cos(p.phase - first.phase) < 0.9999));
  assert(animation.every(p => Math.abs(p.light / first.light - 1) < 0.03));
  assert(wrap.rays === first.rays && Math.cos(wrap.phase - first.phase) > 0.9999);
  assert(Math.abs(wrap.strength - first.strength) < 0.005);
  assert(bright.light > star.light * 1.15 && dim.light < star.light * 0.85, details);
  assert(moving.every(p => Math.abs(p.light / still.light - 1) < 0.01), details);
  assert(horizontal.centerX < 0 && horizontal.centerX > -1, details);
  assert(reverse.centerX > 0 && reverse.centerX < 1, details);
  assert(Math.abs(still.xx / still.yy - 1) < 0.05, details);
  for (const p of moving) {
    const anisotropy = Math.hypot(p.xx - p.yy, 2 * p.xy) / (p.xx + p.yy);
    assert(anisotropy > 0.05 && anisotropy < 0.32, details);
  }
  assert(horizontal.xx > horizontal.yy && vertical.yy > vertical.xx, details);
  assert(down.xy > 0 && up.xy < 0, details);
}

// Inspect one frame of the compiled engine, before the point shader. Compare
// the real catalog entry to a head at the same received V and direction.
// Zero scattered lux isolates the direct point response from flash adaptation.
async function capturePoints() {
  const { engine } = window;
  const { direction, radians } = await import('./math.js');
  const { red, blue } = await import('./sky/extinction-data.js');
  const { extinctionAt, opticalPath, visualTransmission, transmission } = await import('./sky/extinction.js');
  const { promptDuration } = await import('./meteor/meteor-light.js');
  const { magnitudeFlux } = await import('./sky/photometry.js');
  const { glContext: gl, observer } = engine;
  const sirius = direction(101.287 * radians, -16.716 * radians);
  const sightline = engine.convertFrame(observer, 'ICRF', 'OBSERVED_GEOM', sirius).slice(0, 3);
  const k = extinctionAt(observer.elevation / 1000);
  const reference = magnitudeFlux(-1.44) * visualTransmission(sightline[2], k);
  const magnitudes = [-16, -12, -9, -8, -5, -3, -1, 0, 1, 2, 3, 4, 5, 6, 6.5];
  const records = [reference, ...magnitudes.map(magnitudeFlux)]
    .map(flux => [...sightline, flux, 0, 1, 1, 1, ...sightline, 0]);
  const traversing = records.slice(1, 11).map(row =>
    [...row.slice(0, 8), sightline[0], sightline[1] + 0.025, sightline[2], promptDuration]);
  // A neutral source of fixed brightness before entering the atmosphere.
  // Sample the same direction as Sirius to isolate the direct column.
  const path = opticalPath(sightline[2], k);
  const tint = [transmission(path, red), visualTransmission(sightline[2], k), transmission(path, blue)]
    .map((value, _, bands) => Math.sqrt(value / bands[0]));
  const transmitted = magnitudeFlux(-8) * visualTransmission(sightline[2], k);
  records.push([...sightline, transmitted, 0, ...tint, ...sightline, 0]);
  // Warm heads with fixed received flux. A radial trajectory can cover
  // substantial physical distance without crossing a retinal aperture.
  const speedTests = [0, 0, 8, 30, 60];
  const horizontal = Math.hypot(sightline[0], sightline[1]);
  const tangent = [-sightline[1] / horizontal, sightline[0] / horizontal, 0];
  const samples = speedTests.map((speed, i) => {
    const angle = speed * radians * promptDuration;
    const previous = sightline.map((v, j) =>
      (i === 1 ? 1.01 : 1) * (v * Math.cos(angle) + tangent[j] * Math.sin(angle)));
    return [...sightline, 1, 0, 1, 0.72, 0.48, ...previous, promptDuration];
  });
  records.unshift(...samples, ...traversing);
  const data = Float64Array.from(records.flatMap(row => [...row, ...row.slice(5, 8), 1, 0, 0, 0, 0, 0, 0]));
  const pointer = engine._malloc(data.byteLength);
  const original = gl.drawArrays;
  const heads = [];
  let star;
  try {
    if (!engine._prototype_project(...sightline, pointer)) throw Error('Sirius outside view');
    const [x, y] = engine.HEAPF64.subarray(pointer / 8, pointer / 8 + 2);
    const centerX = 2 * x / innerWidth - 1;
    const centerY = 1 - 2 * y / innerHeight;
    engine.HEAPF64.set(data, pointer / 8);
    if (!engine._prototype_set_meteor_lights(pointer, records.length)) throw Error('Light buffer failed');
    gl.drawArrays = function(mode, first, count) {
      if (mode === gl.POINTS) {
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        const catalog = gl.getAttribLocation(program, 'a_star_optics') >= 0;
        const moving = gl.getAttribLocation(program, 'a_motion') >= 0;
        if (catalog || moving) {
          const viewport = gl.getParameter(gl.VIEWPORT);
          if (viewport[2] !== gl.drawingBufferWidth || viewport[3] !== gl.drawingBufferHeight)
            throw Error('Point viewport and drawing buffer dimensions differ');
          // star_vertex_t and moving_point_vertex_t in render_gl.c.
          const stride = catalog ? 16 : 24;
          const vertices = new DataView(new ArrayBuffer(count * stride));
          gl.getBufferSubData(gl.ARRAY_BUFFER, first * stride, vertices);
          for (let i = 0; i < count; i++) {
            const offset = i * stride;
            const dx = (vertices.getFloat32(offset, true) - centerX) * gl.drawingBufferWidth / 2;
            const dy = (vertices.getFloat32(offset + 4, true) - centerY) * gl.drawingBufferHeight / 2;
            if (Math.hypot(dx, dy) > 3) continue;
            const alpha = vertices.getUint8(offset + 15) / 255;
            if (catalog) star = { radius: vertices.getUint16(offset + 8, true) / 256, alpha };
            else heads.push({ radius: vertices.getFloat32(offset + 8, true), alpha,
              rgb: [12, 13, 14].map(i => vertices.getUint8(offset + i)) });
          }
        }
      }
      return original.call(this, mode, first, count);
    };
    await new Promise(resolve => { requestAnimationFrame(resolve); });
    const fireball = heads.pop();
    return { star, fireball, warm: heads.splice(0, samples.length), moving: heads.splice(0, traversing.length), heads, magnitudes, error: gl.getError(), bortle: engine.core.bortle_index,
      fov: engine.core.fov / radians, elevation: observer.elevation };
  } finally {
    gl.drawArrays = original;
    engine._prototype_set_meteor_lights(0, 0);
    engine._free(pointer);
  }
}

export async function checkPointMagnitudes({ site, send, waitFor, evaluate, appReady }) {
  const cases = [
    [26.5, 48, 0, 120, 1], [26.5, 48, 0, 32, 1],
    [26.5, 48, 0, 32, 6], [68, 6, 4000, 120, 1],
    // Exercise both reduced drawing scales, including half-pixel rounding.
    [26.5, 48, 0, 120, 1, 1.75], [26.5, 48, 0, 120, 1, 1.5],
    // At 1.25×, 430 CSS pixels round up to 538 backing pixels.
    [26.5, 48, 0, 120, 6, 1.25],
  ];
  let highFireball, darkColors;
  for (const [lat, alt, elevation, fov, bortle, deviceScaleFactor = 2] of cases) {
    await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 740, deviceScaleFactor, mobile: true });
    const url = new URL(site);
    url.hash = new URLSearchParams({ shower: 'leonids-2001', utc: '2001-11-18T18:16:00.000Z',
      zhr: 0, r: 2.1, lat, lon: 128, elevation, az: 180, alt, fov: 120, bortle, twinkle: 'off' });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: url.href });
    await waitFor(appReady);
    if (fov !== 120) await setOpticalTestRange(evaluate, fov);
    await waitFor("renderedFrames > 45 && document.querySelector('#startup-screen').hidden");
    const result = await evaluate('(' + capturePoints + ')()');
    const { star, heads: [match, ...curve], magnitudes, error } = result;
    const details = JSON.stringify({ lat, fov, bortle, ...result });
    assert.equal(error, 0, details);
    assert(result.bortle === bortle && result.elevation === elevation && Math.abs(result.fov - fov) < 1e-5, details);
    assert(star && match && Math.abs(match.radius - star.radius) < 0.025 && match.alpha === star.alpha, details);
    assert(curve.length >= 10, details);
    assert(result.moving.length === 10 && result.moving.every((p, i) => p.radius > 0
      && p.radius < curve[i].radius && (!i || p.radius < result.moving[i - 1].radius)), details);
    const colors = result.warm.map(p => p.rgb);
    assert.deepEqual(colors[0], colors[1], 'Distance change alone must not dilute a point color');
    if (lat === 26.5 && bortle === 1) {
      darkColors ??= colors;
      assert.deepEqual(colors, darkColors, 'Zoom and DPR must not change the received color');
      assert(colors[0][2] < colors[3][2] && colors[3][2] < colors[4][2], details);
      assert(colors.every(([r, g, b]) => r > g && g > b), details);
    }
    if (fov === 120 && bortle === 1 && deviceScaleFactor === 2) {
      const { fireball } = result;
      assert(fireball.radius < curve[magnitudes.indexOf(-8)].radius, details);
      if (lat === 26.5) highFireball = fireball;
      else {
        assert(fireball.radius < highFireball.radius, details);
        const ratio = p => p.rgb[0] / p.rgb[2];
        assert(ratio(fireball) > ratio(highFireball) && ratio(highFireball) > 1, details);
      }
    }
    if (lat === 26.5 && bortle === 1) {
      // At the same site, zooming in should recover faint catalog-level
      // signals. Wide fields should smoothly dim them before culling.
      const faint = curve[magnitudes.indexOf(5)];
      if (fov === 120) {
        assert(faint?.radius > 0 && faint.radius < 1 && faint.alpha === 1, details);
        assert(curve.length < magnitudes.length, details);
      } else {
        assert.equal(curve.length, magnitudes.length, details);
        assert(faint?.radius > 2.1 && faint.alpha === 1, details);
      }
    }
    // Signal stays ordered below one pixel. Alpha is reserved for flash attenuation.
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1], b = curve[i];
      assert(a.radius > b.radius && a.alpha === 1 && b.alpha === 1, details);
    }
  }
}
