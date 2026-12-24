// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setOpticalTestRange } from './session.mjs';

// Walk the same physical population through the compiled engine's real
// optics. Comparing samples also catches accidental zoom-dependent metering.
async function sweep() {
  const { engine } = window;
  const { curveSize, contrastStep } = await import('./sky/meteor-visibility.js');
  const { createMeteorCamera } = await import('./sky/meteor-camera.js');
  const { createObservingConditions } = await import('./sky/observing-conditions.js');
  const { createRateEstimate } = await import('./sky/rate-estimate.js');
  const { visibleFieldFraction } = await import('./sky/field-of-view.js');
  const { countedMagnitude, meteorFieldTarget } = await import('./meteor/meteor-sampling.js');
  const { direction, radians } = await import('./math.js');
  const { magnitudeFlux } = await import('./sky/photometry.js');
  const { solveMeteorBatch } = await import('./meteor/meteor-flight.js');
  const camera = createMeteorCamera(engine);
  const conditions = createObservingConditions();
  const estimate = createRateEstimate();
  const ray = direction(Math.PI, 48 * radians);
  const results = [];
  // This wide portrait view includes the foreground of the default panorama.
  // A missing natural light term used to make the whole patch pure black.
  function terrainSample() {
    const gl = engine.glContext;
    const width = 128, height = 16;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels((gl.drawingBufferWidth - width) >> 1, Math.floor(gl.drawingBufferHeight * 0.08),
      width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i];
      g += pixels[i + 1];
      b += pixels[i + 2];
    }
    return { green: g / (width * height), warmth: r / b };
  }
  // Use the central channel medians to exclude stars and the diffuse
  // foreground. This includes the actual sRGB and final exposure passes.
  function skySample() {
    const gl = engine.glContext;
    const side = 32;
    const rgba = new Uint8Array(side * side * 4);
    gl.readPixels((gl.drawingBufferWidth - side) >> 1, (gl.drawingBufferHeight - side) >> 1,
      side, side, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    const [r, g, b] = [0, 1, 2].map(channel => {
      const samples = new Uint8Array(side * side);
      for (let i = 0; i < samples.length; i++) samples[i] = rgba[i * 4 + channel];
      return samples.sort()[samples.length / 2];
    });
    return { r, g, b };
  }
  const wait = async frames => {
    for (let i = 0; i < frames; i++) await new Promise(resolve => { requestAnimationFrame(resolve); });
  };
  try {
    engine.lookAt(ray, 0);
    for (const bortle of [1, 3, 6, 9]) {
      engine.core.bortle_index = bortle;
      await wait(16);
      let original;
      for (const fov of [150, 80, 32, 5, 150]) {
        engine.core.fov = fov * radians;
        await wait(5);
        const samples = !original ? { terrain: terrainSample(), sky: skySample() } : {};
        const luminance = engine._prototype_sky_luminance();
        const view = conditions({ radiant: direction(0, 60 * radians),
          luminance: engine._prototype_population_luminance(), elevation: 0, zhr: 90000,
          preset: { r: 2.1, speed: 71, maximumMass: 7.3, targetAltitude: 97 },
          display: { limitingMagnitude: 'auto', showTrains: true } });
        const jobs = Array.from({ length: 24 }, (_, i) => ({
          time: i / 75, seed: 23 * i,
          point: meteorFieldTarget(view.field, (i + 0.5) / 24, (i * 0.618) % 1),
          magnitude: countedMagnitude(view.flight.distribution, () => (i + 0.5) / 24),
        }));
        const batch = solveMeteorBatch({ ...view.flight, jobs });
        original ??= batch;
        for (const key of ['samples', 'atlas']) {
          if (!batch.events.length || batch[key].length !== original[key].length ||
              !batch[key].every((value, i) => value === original[key][i]))
            throw Error('Zoom changed the seed-matched ' + key);
        }
        const lens = camera.read();
        const visible = estimate(view, lens);
        const geometry = visibleFieldFraction(view.field, 0, lens, () => 1);
        const { visibility } = lens;
        if (fov === 32) {
          if (bortle > 1 && visibility.sky[0] <= visibility.referenceOffset)
            throw Error('Missing horizon padding in the visibility map');
          const { contrast, referenceOffset } = visibility;
          for (let i = 0; i < contrast.length; ++i) {
            const v = contrast[i];
            if (!(v > 0 && v <= 1) || (i % curveSize && v > contrast[i - 1])
                || (i >= curveSize && v > contrast[i - curveSize]))
              throw Error('Invalid finite-area gain at index ' + i);
          }
          for (let i = 0; i <= 25; i++) {
            const gain = visibility.pointGain(referenceOffset + i * contrastStep);
            if (Math.abs(gain - 10 ** (-0.4 * i * contrastStep)) > 1e-6)
              throw Error('Point threshold disagrees with sky offset');
          }
        }
        results.push({ bortle, fov, luminance, ...samples, scheduled: view.rate, visible,
          weight: visible / (60 * view.rate * geometry),
          faint: visibility.response(magnitudeFlux(5), visibility.offset(...ray)),
          penalty: visibility.offset(...ray), moon: visibility.hasMoon,
          maximum: Math.max(...visibility.sky, ...(visibility.hasMoon ? visibility.moon : [])), error: engine.glContext.getError() });
      }
    }
    return results;
  } finally {
    camera.dispose();
  }
}

export async function checkMeteorVisibility({ site, send, waitFor, evaluate, appReady }) {
  let darkTerrain;
  for (const [year, utc, lat, lon] of [[2001, '18T18:16', 26.5, 128], [2002, '19T10:46', 31.96, -111.6]]) {
    const url = new URL(site);
    url.hash = new URLSearchParams({ shower: 'leonids-' + year, utc: year + '-11-' + utc + ':00.000Z',
      zhr: 0, r: 2.1, lat, lon, elevation: 0, az: 180, alt: 48, fov: 120 });
    await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 740, deviceScaleFactor: 2, mobile: true });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: url.href });
    await waitFor(appReady);
    await waitFor("renderedFrames > 50 && document.querySelector('#startup-screen').hidden");
    await setOpticalTestRange(evaluate, 150);
    const rows = await evaluate('(' + sweep + ')()');
    const backgrounds = rows.filter(row => row.sky);
    const terrain = backgrounds[0].terrain;
    if (year === 2001) {
      darkTerrain = terrain.green;
      assert(darkTerrain > 0 && darkTerrain < backgrounds.find(row => row.bortle === 6).terrain.green,
        'Expected visible terrain that brightens with skyglow');
    } else {
      assert(terrain.green > darkTerrain, 'Moonlight should reveal more terrain');
    }
    // Compare the same patch of photograph so the underlying surface
    // color cancels. Brightness alone used to leave its ratios unchanged.
    assert(backgrounds.at(-1).terrain.warmth > terrain.warmth * 1.05, JSON.stringify(backgrounds));
    assert(backgrounds[0].sky.b > backgrounds[0].sky.r, JSON.stringify(backgrounds));
    const urban = backgrounds.at(-1).sky;
    assert(urban.r > urban.b && urban.r - urban.b <= 10, JSON.stringify(urban));
    let previous;
    for (const { bortle: level } of backgrounds) {
      const group = rows.filter(row => row.bortle === level);
      const [wide, medium, close, narrow, back] = group;
      const details = JSON.stringify(group);
      assert(group.every(row => !row.error && row.scheduled === wide.scheduled
        && row.visible > 0 && row.weight > 0 && row.weight < 1.000001), details);
      assert(wide.visible > medium.visible && medium.visible > close.visible && close.visible > narrow.visible, details);
      assert(Math.abs(wide.weight - back.weight) < 0.002 && close.weight > wide.weight, details);
      if (level === 1) {
        assert(wide.faint < close.faint, details);
        assert.equal(wide.moon, year === 2002);
        if (wide.moon) assert(wide.maximum > wide.penalty + 1, details);
      } else {
        // In the old renderer a bright Moon plus more skyglow could
        // produce a darker sky, although the light meter increased.
        // The night-sky increment can be smaller than an 8-bit code
        // under a bright Moon. Check the unsaturated meter as well.
        assert(wide.luminance > previous.luminance && wide.sky.g >= previous.sky.g, JSON.stringify(backgrounds));
        assert(wide.visible < previous.visible && wide.penalty > previous.penalty, details);
      }
      previous = wide;
    }
  }
}
