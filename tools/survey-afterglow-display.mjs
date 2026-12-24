// SPDX-License-Identifier: AGPL-3.0-only
// Compare screen contrast between builds independently of the observer
// survey. This probe uses the actual shader, linear blend and sky composite.
import assert from 'node:assert/strict';
import { createShowerState } from '../site/showers/shower-state.js';
import { reference } from '../site/sky/meteor-optics.js';
import { flights } from './afterglow-flights.mjs';
import { continuity, headEnd, observe } from './afterglow-visibility.mjs';
import { surveySkies } from './afterglow-sky.mjs';
import { openChromeTestPage } from './chrome-test-session.mjs';

async function installProbe(gaps, skyCode) {
  const { fullDetail } = await import('./render-detail.js');
  const { createMeteorWebGL } = await import('./meteor/meteor-webgl.js');
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const { linear } = await import('./sky/meteor-optics.js');
  const { trainBounds, compactTrain } = await import('./meteor/meteor-packing.js');
  const { MeteorVisibility } = await import('./sky/meteor-visibility.js');
  const visibility = new MeteorVisibility();
  visibility.contrast.fill(1);
  visibility.curve.fill(1);
  visibility.referenceOffset = 0;
  visibility.skyRevision = visibility.toneRevision = 1;
  const canvas = document.createElement('canvas');
  const width = canvas.width = 860, height = canvas.height = 48;
  const gl = canvas.getContext('webgl2', { antialias: false });
  const display = createSceneDisplay(gl);
  display.setAppearance(visualObserver);
  const effects = createMeteorWebGL(gl);
  effects.physicalTrails.setAppearance(visualObserver);
  const pixels = new Uint8Array(width * height * 4);
  const unit = v => v.map(x => x / Math.hypot(...v));
  const cross = ([a,b,c], [d,e,f]) => [b*f-c*e, c*d-a*f, a*e-b*d];
  const lens = 0.5 / Math.tan(Math.PI / 6); // 120° across the long axis of the strip
  const scale = 2;
  const sky = linear(skyCode / 255);
  // Measure the same display output as the viewer. The scene target
  // contains half-float linear light, and the final dither varies by pixel.
  function readFrame(overlay, target) {
    display.beginAtmosphere();
    gl.clearColor(sky, sky, sky, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(overlay);
    display.present();
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, target);
    const error = gl.getError();
    if (error) throw Error('Afterglow WebGL readback failed: ' + error);
  }
  const background = new Uint8Array(pixels.length);
  readFrame(null, background);
  if (!background[0]) throw Error('Missing reference sky');

  // Center the projected path horizontally. Exclude the moving head
  // and late chemistry so neither contributes to measured persistence.
  window.probe = (train, end) => {
    const { track } = train;
    for (const p of track) p.vapor = 0;
    train.birth = 0;
    train.times = track.map(p => p.depositedAt);
    train.atlas = compactTrain(train).data;
    train.bounds = trainBounds(train);
    const a = unit(track[0].position), b = unit(track.at(-1).position);
    const y = unit(cross(a, b)), z = unit(a.map((v, i) => -v - b[i])), x = cross(y, z);
    const camera = { detail: fullDetail,
      rotation: Float32Array.from(x.flatMap((v, i) => [v, y[i], z[i]])),
      x: lens, y: lens * width / height, refraction: 0, angularMargin: 0.00002,
      pixelsPerRadian: width * lens / 4, maxPixelsPerRadian: width * lens / 2,
      fieldOfView: 2 * Math.PI / 3, visibility,
    };
    const frames = [];
    for (let tick = 0; tick < 35; tick++) {
      const age = end + (tick + 0.5) * 0.1;
      if (age > train.end) break;
      effects.begin(age, false);
      effects.physicalTrails.train(train, age, camera, width / scale, height / scale, 1 / scale);
      const overlay = effects.prepare(width / scale, height / scale, scale, camera);
      readFrame(overlay, pixels);
      const column = new Float32Array(width);
      let greenExcess = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const c = i / 4 % width;
        const red = pixels[i] - background[i];
        const green = pixels[i + 1] - background[i + 1];
        const blue = pixels[i + 2] - background[i + 2];
        column[c] = Math.max(column[c], 0.2126 * red + 0.7152 * green + 0.0722 * blue);
        greenExcess = Math.max(greenExcess, green - Math.max(red, blue));
      }
      frames.push({ peak: Math.max(...column), greenExcess, pairs: gaps(column) });
    }
    return frames;
  };
}

// Smooth by one device pixel. Require a 30% dip, two pixels of separation
// on each side, and both peaks at least eight luma codes above the sky.
function gaps(column) {
  const line = Float32Array.from(column, (v, i) =>
    ((column[i - 1] ?? 0) + 2 * v + (column[i + 1] ?? 0)) / 4);
  const peaks = [], pairs = [];
  for (let i = 1; i < line.length - 1; i++) {
    if (line[i] >= 8 && line[i] > line[i - 1] && line[i] >= line[i + 1]) peaks.push(i);
  }
  for (const left of peaks) {
    for (const right of peaks) {
      if (right - left < 4) continue;
      let valley = left;
      for (let i = left + 1; i < right; i++) if (line[i] < line[valley]) valley = i;
      const weak = Math.min(line[left], line[right]);
      if (valley - left >= 2 && right - valley >= 2 && line[valley] <= 0.7 * weak)
        pairs.push({ left, valley, right, score: weak - line[valley] });
    }
  }
  return pairs;
}

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:8765/');
const size = Number(process.argv[3] ?? 1000);
const shower = process.argv[4] ?? 'perseids';
const skyCode = Number(process.argv[5] ?? reference * 255);
const magnitude = process.argv[6] === undefined ? null : Number(process.argv[6]);
assert(Number.isSafeInteger(size) && size > 0);
assert(Object.hasOwn(createShowerState().presets, shower), 'Unknown shower preset');
assert(Number.isSafeInteger(skyCode) && skyCode > 0 && skyCode < 255, 'Expected a sky code from 1 to 254');
assert(magnitude === null || Number.isFinite(magnitude), 'Expected an apparent magnitude');
const [dark] = surveySkies();
const { send, evaluate, close } = await openChromeTestPage();
try {
  await send('Page.enable');
  await send('Page.navigate', { url: new URL('credits.html', site).href });
  for (let i = 0; i < 100; i++) {
    if (await evaluate('document.readyState === "complete" && location.pathname.endsWith("credits.html")')) break;
    if (i === 99) throw Error('Credits page did not load');
    await new Promise(resolve => { setTimeout(resolve, 100); });
  }
  await evaluate(`(${installProbe})(${gaps}, ${skyCode})`);
  const counts = { 4: 0, 6: 0, 8: 0, 12: 0 };
  let ticks = 0, greenTicks = 0, observerSeconds = 0, observer = 0, shared = 0;
  const at1050ms = { 4: 0, 6: 0, 8: 0 };
  for (const flight of flights(shower, 50, magnitude, size)) {
    const [sample] = observe(flight, [dark]);
    observerSeconds += sample.duration;
    if (sample.sustained >= 1) observer++;
    if (!flight.deposition) continue;
    const frames = await evaluate(`probe(${JSON.stringify(flight.deposition)},${headEnd(flight.solved)})`);
    let last = [], best = 0;
    // Tick 10 is 1.05 s after the head. Expired lines contribute zero.
    const latePeak = frames[10]?.peak ?? 0;
    for (const depth of Object.keys(at1050ms)) {
      if (latePeak >= Number(depth)) at1050ms[depth]++;
    }
    for (const { peak, greenExcess, pairs } of frames) {
      if (peak >= 8) ticks++;
      // Channel contrast separates a green streak from the later pale line.
      if (greenExcess >= 6) greenTicks++;
      best = Math.max(best, continuity(last, pairs));
      last = pairs;
    }
    for (const depth of Object.keys(counts)) if (best >= Number(depth)) counts[depth]++;
    if (best >= 4 && sample.sustained >= 1) shared++;
  }
  console.log({ shower, size, skyCode, magnitude: magnitude ?? '<=-1', at1050ms, meanSeconds: ticks / (10 * size),
    meanGreenSeconds: greenTicks / (10 * size), meanObserverSeconds: observerSeconds / size,
    counts, observer, shared });
} finally {
  await close();
}
