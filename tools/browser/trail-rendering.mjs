// SPDX-License-Identifier: AGPL-3.0-only
// Runs inside the test page. Each probe shares the same calibrated sky,
// projection and WebGL context. Keep browser imports relative to the page.
export async function measureTrails() {
  const { RenderDetail, fullDetail } = await import('./render-detail.js');
  const { createMeteorWebGL } = await import('./meteor/meteor-webgl.js');
  const { apertureFactor, lineGeometry } = await import('./meteor/train-photometry.js');
  const { packetTime } = await import('./meteor/train-atmosphere.js');
  const { TrainHistory } = await import('./meteor/train-history.js');
  const { createMeteorScene } = await import('./meteor/meteor-scene.js');
  const { createSceneDisplay } = await import('./sky/scene-display.js');
  const { visualObserver } = await import('./sky/appearance.js');
  const { compactTrain, packFlight, trainBounds } = await import('./meteor/meteor-packing.js');
  const { sampleMaterial } = await import('./meteor/meteor-material.js');
  const { sampleSpectrum } = await import('./meteor/meteor-spectrum.js');
  const { promptDuration, streak, wakeDuration } = await import('./meteor/meteor-light.js');
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 320;
  const gl = canvas.getContext('webgl2', { antialias: false });
  const display = createSceneDisplay(gl);
  display.setAppearance({ ...visualObserver, sceneStops: 0 });
  const effects = createMeteorWebGL(gl);
  effects.physicalTrails.setAppearance(visualObserver);
  const width = canvas.width, height = canvas.height;
  const { MeteorVisibility, curveStart, curveStep, curveSize, contrastStep } = await import('./sky/meteor-visibility.js');
  const visibility = new MeteorVisibility();
  visibility.referenceOffset = 0;
  // A synthetic threshold with explicit dependence on both axes.
  // The browser sweep separately validates the engine's true coefficients.
  visibility.contrast.forEach((_, i, values) => {
    const penalty = (i % curveSize) * contrastStep;
    values[i] = 10 ** (-0.4 * penalty * (1 + Math.floor(i / curveSize) / 10));
  });
  visibility.skyRevision = 1;
  visibility.toneRevision = 0;
  function setLimit(limit) {
    visibility.toneRevision++;
    visibility.curve.forEach((_, i, data) => {
      data[i] = Math.min(1, Math.max(0, 0.5 + limit - (curveStart + curveStep * i)));
    });
  }
  setLimit(6);
  const camera = { detail: fullDetail, rotation: Float32Array.from([1,0,0,0,0,-1,0,1,0]),
    x: 0.68, y: 1.5, refraction: 0, angularMargin: 0.00002,
    pixelsPerRadian: 261, maxPixelsPerRadian: 432, visibility };

  const total = p => p.reduce((a, b) => a + b, 0);
  function composite(overlay, litSide, background = 0) {
    display.beginAtmosphere();
    if (background) {
      const light = ((background + 0.055) / 1.055) ** 2.4;
      gl.clearColor(light, light, light, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (litSide) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(litSide === 'left' ? 0 : width / 2, 0, width / 2, height);
      const lit = ((70 / 255 + 0.055) / 1.055) ** 2.4;
      gl.clearColor(lit, lit, lit, 0.25);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
    }
    display.begin();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    display.compositeSky(overlay);
    display.present();
  }
  function renderPixels(overlay = effects.prepare(width, height, 1, camera), litSide) {
    composite(overlay, litSide);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  }
  function profile(pixels) {
    const profile = new Float64Array(width);
    for (let i = 0; i < pixels.length; i += 4) profile[(i / 4) % width] += pixels[i] + pixels[i + 1] + pixels[i + 2];
    return profile;
  }

  function measureWakes() {
    const uniform = () => 0.5;
    const spectrum = sampleSpectrum('perseids', sampleMaterial('perseids', uniform), 0.03, -8.7, uniform);
    const flight = { peak: 3000, peakIndex: 40, extinctionSite: visibility.extinctionSite, dt: 0.0125, spectrum,
      samples: Array.from({ length: 41 }, (_, i) => ({ position: [-85 + i * 4.25, 100, 35],
        altitude: 100, speed: 71, dragFraction: 0.016, depositedMass: 1e-5, mass: 0.01, power: 4500000, flux: 3000 })) };
    flight.sampleCount = flight.samples.length;
    const fade = wakeDuration(flight);
    const end = (flight.sampleCount - 1) * flight.dt;
    function draw(meteor, age) {
      const { heads, wake, wakeEnds } = packFlight(meteor);
      const packet = { ...meteor, samples: heads, atlas: wake, wakeEnds };
      effects.begin(age, false);
      effects.physicalTrails.meteor(packet, age, camera, width, height, 1);
      return profile(renderPixels());
    }
    const early = draw(flight, end + 0.08);
    const mid = draw(flight, end + 0.65 * fade);
    const expired = draw(flight, end + fade + 0.01);
    const first = early.findIndex(v => v > 0);
    const last = early.findLastIndex(v => v > 0);
    const center = Math.round((first + last) * 0.5);
    const mean = (p, a, b) => total(p.slice(a, b)) / (b - a);
    // Keep every segment within one exposure to isolate the point response
    // while still crossing the high-resolution lunar patch.
    function uniformFlight(flux, dt) {
      const meteor = { ...flight, peak: flux, dt,
        samples: flight.samples.map(sample => ({ ...sample, flux })) };
      return meteor;
    }
    const faint = uniformFlight(0.01, promptDuration / flight.sampleCount);
    const promptLight = () => total(draw(faint, promptDuration));
    const clear = promptLight();
    // Revisions belong to a camera. Reusing its numbers on a second
    // camera must not reuse the first camera's response on the GPU.
    const alternate = Object.assign(new MeteorVisibility(), visibility);
    alternate.curve = new Float32Array(curveSize);
    camera.visibility = alternate;
    if (promptLight() !== 0) throw Error('Stale response after switching cameras');
    camera.visibility = visibility;
    if (promptLight() !== clear) throw Error('Original response lost on camera restore');

    setLimit(5);
    const partial = promptLight();
    setLimit(4);
    const hidden = promptLight();
    setLimit(6);
    const restored = promptLight();
    visibility.sky.fill(2);
    visibility.skyRevision++;
    const washedOut = promptLight();
    visibility.sky.fill(0);
    // A bright lunar patch affects just the part of the streak that crosses
    // it. Moving the Moon below the horizon must ignore the old tile.
    visibility.moon.fill(2);
    visibility.moonCenter.set([0, 100 / (Math.hypot(100, 35) + 35)]);
    visibility.skyRevision++;
    const moonlit = promptLight();
    visibility.moonCenter.fill(3);
    visibility.skyRevision++;
    const moonset = promptLight();

    // A delayed wake is no longer part of the moving point. Change only
    // the stellar cutoff, keeping the local extended-source gain fixed.
    const delayed = uniformFlight(0.8, faint.dt);
    const wakeAge = delayed.dt * (delayed.sampleCount - 1) + streak.fadeEnd + 0.01;
    const after = draw(delayed, wakeAge);
    setLimit(-1);
    const afterHiddenHead = draw(delayed, wakeAge);
    visibility.sky.fill(1);
    visibility.skyRevision++;
    const attenuatedWake = total(draw(delayed, wakeAge));
    visibility.sky.fill(0);
    visibility.skyRevision++;
    setLimit(6);

    // Resolve a single long span during the transition from the moving
    // head to the wake. A per-span age would give a flat staircase.
    const step = streak.fadeEnd - promptDuration;
    const transition = uniformFlight(3000, step);
    transition.samples.forEach((sample, i) => {
      sample.position = [i <= 19 ? -48 : 48, 100, 35];
    });
    const gradient = draw(transition, 20 * step + promptDuration);
    const ramp = [-48, -24, 0, 24, 48].map(x =>
      mean(gradient, width / 2 + x - 2, width / 2 + x + 2));

    // Read a fully covered pixel over a known reference sky. The two
    // strokes must add in linear light, before encoding to 8-bit sRGB.
    function strokeLight(count) {
      effects.begin(0, false);
      for (let i = 0; i < count; i++)
        effects.stroke(128, height / 2, width - 128, height / 2, 0xffffff, 0.12, 2, 1);
      composite(effects.prepare(width, height, 1, camera), undefined, 20 / 255);
      const pixel = new Uint8Array(4);
      gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const linear = code => ((code / 255 + 0.055) / 1.055) ** 2.4;
      return linear(pixel[0]) - linear(20);
    }
    const single = strokeLight(1);
    const double = strokeLight(2);
    // Slow grazers can have more than 128 rows of 64 spans. The wake
    // must remain visible as it moves across that texture boundary.
    const grazer = { ...flight, sampleCount: 10223 };
    grazer.samples = Array.from({ length: grazer.sampleCount }, (_, i) => ({
      ...flight.samples[0], position: [-85 + 170 * i / (grazer.sampleCount - 1), 100, 35],
    }));
    const longWake = [8000, 8192, 9000].map(i => total(draw(grazer, i * grazer.dt)));

    // Look away before and after the first upload. Re-enter at the
    // same age to check the complete live wake survives both paths.
    const { heads, wake, wakeEnds } = packFlight(flight);
    const packet = { ...flight, samples: heads, atlas: wake, wakeEnds };
    const away = { ...camera, rotation: Float32Array.from([1,0,0,0,0,1,0,-1,0]) };
    const wakePan = [away, camera, away, camera].map(view => {
      const age = end + 0.08;
      effects.begin(age, false);
      effects.physicalTrails.meteor(packet, age, view, width, height, 1);
      const queued = effects.physicalTrails.hasInstances();
      const pixels = renderPixels(effects.prepare(width, height, 1, view));
      return [queued, total(profile(pixels))];
    });
    return {
      ramp, clear, partial, hidden, restored, washedOut, moonlit, moonset, first, last,
      wake: total(after), sameWake: after.every((v, i) => v === afterHiddenHead[i]),
      single, double, attenuatedWake, beginning: mean(early, first, first + 12),
      middle: mean(early, center - 6, center + 6), ending: mean(early, last - 11, last + 1),
      wakePan, longWake, fresh: total(early), fading: total(mid), expired: total(expired),
    };
  }

  // Fresh and mature trains have different texture layouts, but their
  // projections should be identical after the last span has formed.
  const track = Array.from({ length: 5 }, (_, i) => ({
    position: [-85 + i * 42.5, 100, 35], wind: [0,0,0], perturbation: [0,0,0], depositedAt: i / 10,
    vapor: 0.6, ionYield: 1, greenStrength: 20, greenDecayRate: 2, greenRise: 0.04, redStrength: 6, metalStrength: 12,
    diffusion: 0.000012, loss: 0.5, oxidant: 0.5, initialSpread: 0.020,
    delayedMetal: 6, lowFraction: 0.25, coolingTime: 0.13, depletion: i / 10,
  }));
  function makeTrain(knots, spanEnds = [60,60,60,60]) {
    const sample = { track: knots, spanEnds: Float32Array.from(spanEnds), duration: 60, birth: 0, end: 60, promptEnd: 8,
      times: knots.map(p => p.depositedAt), bounds: trainBounds({ track: knots }) };
    const { data, emission } = compactTrain(sample);
    sample.atlas = data;
    sample.emission = emission;
    return sample;
  }
  const trails = effects.physicalTrails;
  // Measure monochromatic linear excess before thresholding, tone
  // mapping or 8-bit rounding can bury a broad, faint patch.
  const target = gl.createFramebuffer();
  const linearPixels = new Float32Array(width * height * 4);
  function emittedLight(sample, age, view = camera) {
    effects.begin(age, false);
    trails.train(sample, age, view, width, height, 1);
    const texture = effects.prepare(width, height, 1, view);
    if (!texture) {
      linearPixels.fill(0);
      return 0;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, linearPixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let sum = 0;
    for (let i = 0; i < linearPixels.length; i += 4) sum += linearPixels[i];
    return sum;
  }
  const detail = new RenderDetail();
  const train = makeTrain(track);

  function measurePrompt() {
    // Two prompt-only ends expire before migration. The remaining endpoints
    // start partway through the worker packet, with distinct span expiries.
    const ends = [4, 48, 56, 4];
    const clipped = makeTrain(track, ends);
    // The same subdivision rate drives instance count and the GLSL tip
    // position. Check coverage during transitions, when a missing span
    // or a mismatched shader rate would leave a visible gap.
    const tips = [];
    const brightTip = makeTrain(track.map(point => ({ ...point, greenStrength: 400 })));
    function tipCoverage(strip) {
      const start = strip.findIndex(v => v > 0);
      const end = strip.findLastIndex(v => v > 0);
      const holes = strip.slice(start, end + 1).filter(v => v === 0).length;
      return { light: total(strip), start, end, holes };
    }
    for (const frames of [0, 50, 50, 720]) {
      for (let i = 0; i < frames; i++) {
        if (frames === 720) detail.observe(16.7, 8);
        else detail.observe(40, 27);
      }
      camera.detail = detail.current;
      const age = 0.357;
      // At the advancing tip only a few milliseconds of light have
      // arrived. Dithering a sub-code signal can alternate 0 and 1
      // across adjacent pixels. Check continuity before quantization.
      emittedLight(makeTrain(track), age);
      const linear = tipCoverage(profile(linearPixels));
      // Also exercise the final display pass with a clearly visible tip.
      effects.begin(age, false);
      trails.train(brightTip, age, camera, width, height, 1);
      const display = tipCoverage(profile(renderPixels()));
      tips.push({ rate: camera.detail.tipRate, linear, display });
    }
    const transfers = [];
    for (const age of [10, 50]) {
      const original = makeTrain(track, ends);
      effects.begin(age, true);
      trails.train(original, age, camera, width, height, 1);
      const before = renderPixels();
      effects.begin(age, true);
      trails.matureTrain(clipped, age, camera, width, height, 1);
      const after = renderPixels();
      transfers.push(clipped.slot.count === 2 && total(profile(before)) > 0
        && before.every((value, i) => value === after[i]));
    }
    trails.removeResident(clipped);
    // Isolate the fourth emission channel from the head, oxygen,
    // red continuum and persistent layer. Hold angular extent fixed.
    function metalLight(factor, penalty, age, delayedMetal, state = {}) {
      const positions = track.map(p => p.position.map(x => x * factor));
      const line = lineGeometry(positions[0], positions.at(-1));
      const knots = track.map((point, i) => {
        const position = positions[i];
        const gain = 45 * apertureFactor(line, Math.hypot(...position));
        return { ...point, greenStrength: 0, redStrength: 0, vapor: 0, metalStrength: 1.5 * gain,
          delayedMetal: delayedMetal * gain, position, ...state };
      });
      visibility.sky.fill(penalty);
      visibility.skyRevision++;
      effects.begin(age, false);
      trails.train(makeTrain(knots), age, camera, width, height, 1);
      return total(profile(renderPixels()));
    }
    const metal = [metalLight(1, 0, 0.48, 0.3), metalLight(2, 0, 0.48, 0.3), metalLight(1, 1, 0.48, 0.3)];
    const cooling = [metalLight(1, 0, 1.4, 0), metalLight(1, 0, 1.4, 0.9), metalLight(1, 1, 1.4, 0.9)];
    // A paler line adds red and blue. Depleting the charge reduces all three channels.
    const metalState = [[0.03, 0], [0.9, 0], [0.03, 1]].map(([coolingTime, depletion]) =>
      metalLight(1, 0, 0.85, 1.5, { coolingTime, depletion }));
    visibility.sky.fill(0);
    visibility.skyRevision++;
    // Along the same short span, mix the two green sources before tint
    // normalization. Both must contribute to the resulting brightness.
    function promptLightAt(greenStrength, metalStrength, greenRise = 0.04, greenDecayRate = 2, age = 0.2) {
      const knots = track.map(p => ({ ...p, depositedAt: 0.01 * p.depositedAt, greenStrength, metalStrength,
        vapor: 0, redStrength: 0, delayedMetal: 0, greenRise, greenDecayRate }));
      effects.begin(age, false);
      trails.train(makeTrain(knots), age, camera, width, height, 1);
      return total(profile(renderPixels()));
    }
    const overlap = [promptLightAt(5, 0), promptLightAt(0, 12), promptLightAt(5, 12)];
    const oxygen = [promptLightAt(12, 0), promptLightAt(12, 0, 0.3), promptLightAt(12, 0, 0.04, 12)];
    // Compare the same deposits at two ages. The brighter
    // parcel must remain distinct while both fade according to the gas.
    const appearance = [2, 30, 300].map(strength =>
      [0.2, 0.8].map(age => promptLightAt(strength, 0, 0.04, 2, age)));
    effects.begin(2, true);
    trails.train(train, 2, camera, width, height, 1);
    const direct = renderPixels();
    effects.begin(2, true);
    trails.matureTrain(train, 2, camera, width, height, 1);
    const resident = renderPixels();

    setLimit(-1);
    effects.begin(2, true);
    trails.matureTrain(train, 2, camera, width, height, 1);
    const trainHiddenHead = renderPixels();
    setLimit(6);
    return {
      metal, cooling, metalState, overlap, oxygen, appearance, transfers, tips,
      sameEmission: resident.every((v, i) => v === trainHiddenHead[i]),
      train: total(profile(direct)), sameTrain: direct.every((v, i) => v === resident[i]),
    };
  }

  function measureColumn() {
    // Double the distance with the same angular length. The prompt light
    // already contains the projected line factor. The late column must dim.
    const column = [1, 2, 4].map(factor => {
      const knots = track.map(point => ({ ...point, position: point.position.map(x => x * factor) }));
      effects.begin(10, false);
      trails.train(makeTrain(knots), 10, camera, width, height, 1);
      return total(profile(renderPixels()));
    });
    // Isolate source spectra and atmospheric transmission from perception.
    trails.setAppearance({ ...visualObserver, eyeWeight: 0 });
    // Change only the transverse spread. Normalize each profile by its
    // own dark-sky signal to remove geometric dilution and pixel coverage.
    function retainedLight(spread) {
      const sample = makeTrain(track.map(point => ({ ...point, initialSpread: spread })));
      function measure(penalty) {
        visibility.sky.fill(penalty);
        visibility.skyRevision++;
        return emittedLight(sample, 40);
      }
      return measure(1) / measure(0);
    }
    const narrow = retainedLight(0.020);
    const broad = retainedLight(0.255);
    // A fixed column viewed side-on and end-on, at matched range. Include
    // diffusion, resolved rims, a stretch, and transport into low sky.
    const photometry = (options = {}) => {
      const { zoom = 12, range = 100, altitude = 55, length = 3, depth = 0, diffusion = 0.000012,
        stretch = 0, drop = 0, transient = false, count = 4, vapor = 0.025, ionYield = 1, age = 40,
        pulse = 0, loss = 0.5, oxidant = 0.5, prompt = false } = options;
      const a = altitude * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      const view = { ...camera, x: zoom, y: zoom * width / height,
        pixelsPerRadian: width * zoom / 2, maxPixelsPerRadian: width * zoom * 0.51,
        rotation: Float32Array.from([1,0,0, 0,-s,-c, 0,c,-s]) };
      const vertical = -drop / age * (transient ? 1 + age / packetTime : 1);
      const points = Array.from({length: count + 1}, (_, i) => {
        const t = i / count - 0.5;
        const r = range + t * depth;
        const source = prompt ? track[0] : { ...track[0], greenStrength: 0, redStrength: 0,
          metalStrength: 0, delayedMetal: 0 };
        return { ...source, diffusion, vapor, ionYield, loss, oxidant, depositedAt: i / count * 0.01,
          position: [t * length, r * c, r * s + drop],
          // Counter the pulse with steady wind so the centre stays fixed at the sample time.
          wind: [t * stretch / age, pulse * age / (age + packetTime), vertical],
          perturbation: [0, pulse, transient ? vertical : 0] };
      });
      return emittedLight(makeTrain(points, Array(count).fill(60)), age, view);
    };
    // Measure linear light through the entire overlap. Vary only the
    // prompt source, column and viewing angle on identical spans.
    const lightCurve = [1, 2, 3, 5, 8, 12, 15, 17, 20, 25, 30, 40].map(age => ({
      age, side: photometry({ age }), end: photometry({ age, length: 0, depth: 3 }),
      line: photometry({ age, prompt: true, vapor: 0 }), both: photometry({ age, prompt: true }),
      neutral: photometry({ age, ionYield: 0 }),
    }));
    // Check the two ends of the same synthetic column in all three
    // channels. Also reverse the disturbance across a resolved plume.
    function measureRGB(options) {
      const rgb = [photometry(options), 0, 0];
      for (let i = 0; i < linearPixels.length; i += 4) {
        rgb[1] += linearPixels[i + 1];
        rgb[2] += linearPixels[i + 2];
      }
      return rgb;
    }
    const colors = [];
    for (const loss of [0, 1]) {
      for (const age of [6, 20, 40, 50])
        colors.push({ loss, age, rgb: measureRGB({ age, loss, oxidant: loss }) });
    }
    const elevations = [2, 5, 15, 30, 55, 80].map(altitude =>
      ({ altitude, rgb: measureRGB({ altitude }) }));
    const wings = [-0.033, 0, 0.033].map(pulse => {
      const sum = photometry({ pulse, diffusion: 0.0009 });
      let half = 0;
      for (let i = 0; i < linearPixels.length / 2; i += 4) half += linearPixels[i];
      return { sum, fraction: half / sum };
    });
    // Check redistribution in the dilute limit, then vary mixing for a
    // dense column where fresh oxidant also changes production.
    const flux = { lightCurve, colors, elevations, wings,
      dense: photometry({ vapor: 25 }), mixed: photometry({ vapor: 25, diffusion: 0.0009 }),
      side: photometry(), end: photometry({ length: 0, depth: 3 }),
      diffuse: photometry({ diffusion: 0.0009 }), split: photometry({ count: 16 }),
      stretched: photometry({ stretch: 3 }), distant: photometry({ range: 200 }),
      low: photometry({ altitude: 5 }), drifted: photometry({ altitude: 5, drop: 2 }),
      transient: photometry({ altitude: 5, drop: 1.4, transient: true }) };
    // Compare the same column under different magnification, dilution,
    // masking and exposure. Measure its integrated linear RGB, before SDR.
    const testColumn = { age: 14, vapor: 5 };
    // Diffusion also changes reactant supply and the intrinsic spectrum.
    // Measure chroma retention against each column's own raw light.
    const mixedColumn = { ...testColumn, diffusion: 0.0009 };
    const unfiltered = measureRGB(testColumn);
    const mixedRaw = measureRGB(mixedColumn);
    trails.setAppearance(visualObserver);
    const observed = measureRGB(testColumn);
    const zoomed = measureRGB({ ...testColumn, zoom: 2 });
    const diffused = measureRGB(mixedColumn);
    visibility.sky.fill(4);
    visibility.skyRevision++;
    const masked = measureRGB(testColumn);
    visibility.sky.fill(0);
    visibility.skyRevision++;
    const columnColor = { unfiltered, mixedRaw, observed, zoomed, diffused, masked };
    return { narrow, broad, column, columnColor, flux };
  }

  function measureCache() {
    const side = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    function checkStorage(snapshots) {
      const report = trails.report();
      const sizes = report.match(/Mature train textures: ([\d.]+) MiB atlas · ([\d.]+) MiB cache · ([\d.]+) MiB total/);
      const expected = snapshots * side * side * 8 / 2 ** 20;
      if (!sizes || Number(sizes[1]) <= 0 || Number(sizes[2]) !== expected
        || Math.abs(Number(sizes[3]) - Number(sizes[1]) - expected) > 0.01)
        throw Error(`Expected atlas and ${snapshots} cache textures in ${report}`);
    }
    // Exercise a cache update and the subsequent fully composited frame.
    function cacheFrame(time) {
      effects.begin(time, true);
      const cutoff = trails.beginTrains(7000, camera, 1);
      if (train.birth > cutoff) trails.matureTrain(train, time, camera, width, height, 1);
      return effects.prepare(width, height, 1, camera);
    }
    checkStorage(0);
    const initial = total(profile(renderPixels(cacheFrame(12))));
    checkStorage(1);
    visibility.skyRevision++; // An ambient tick during a pending bake must not restart it.
    const halfway = total(profile(renderPixels(cacheFrame(12.18))));
    // Sky contrast and recognition are evaluated at reprojection.
    // Changing the sky must preserve the same snapshot and birth cutoff.
    const frozen = 12.37;
    const snapshot = () => {
      const pixels = profile(renderPixels(cacheFrame(frozen)));
      if (!trails.report().includes('topocentric cache')) throw Error('Train cache restarted');
      return pixels;
    };
    const clearCache = profile(renderPixels(cacheFrame(frozen)));
    checkStorage(2);
    visibility.sky.fill(1);
    visibility.skyRevision++;
    const dimCache = total(snapshot());
    visibility.sky.fill(0);
    visibility.moonCenter.set([0, 100 / (Math.hypot(100, 35) + 35)]);
    visibility.skyRevision++;
    const glareCache = snapshot();
    visibility.moonCenter.fill(3);
    visibility.skyRevision++;
    const cacheRecovered = snapshot().every((v, i) => v === clearCache[i]);
    const cacheSky = { initial, halfway, dark: total(clearCache), dim: dimCache,
      glare: total(glareCache), recovered: cacheRecovered,
      edges: glareCache.every((v, i) => Math.abs(i - width / 2) < 60 || v === clearCache[i]) };
    // Sweep a bright sky patch across the same cached emission. Only
    // the illuminated half should lose contrast, with no cache refresh.
    const overlay = effects.prepare(width, height, 1, camera);
    const reference = profile(renderPixels(overlay));
    const cached = total(reference);
    const localResponse = ['left', 'right'].map((side, i) => {
      const exposed = profile(renderPixels(overlay, side));
      const start = i * width / 2;
      const end = start + width / 2;
      const dark = total(reference.slice(start, end));
      // The half-float background is rounded before final display dither.
      // Subtract an actual blank frame at the same pixel phase.
      const blank = profile(renderPixels(null, side));
      const lit = total(exposed.slice(start, end)) - total(blank.slice(start, end));
      const isolated = exposed.every((v, x) => (x >= start && x < end) || v === reference[x]);
      return { dark, lit, isolated };
    });
    const recovered = profile(renderPixels(overlay)).every((v, x) => v === reference[x]);
    // A zoom into direct geometry must restore the whole visible list
    // before the next draw. A brief pinch back out reuses the same snapshot.
    effects.begin(frozen, true);
    const close = trails.beginTrains(7000, { ...camera, pixelsPerRadian: 540 }, 2);
    const directMode = close === -Infinity && trails.report().endsWith('direct');
    checkStorage(2); // Temporarily drawing directly still retains both textures.
    effects.begin(frozen, true);
    const reusedLayer = trails.beginTrains(7000, camera, 1) >= train.birth;
    const wide = profile(renderPixels(cacheFrame(frozen)));
    const restoredCache = directMode && reusedLayer && wide.every((v, i) => v === clearCache[i])
      && trails.report().includes('topocentric cache');
    // At a fixed zoom, the optical limit is just too fine for this
    // snapshot. Both lower detail levels can reuse it. On recovery
    // the same view must immediately return to direct geometry.
    detail.reset();
    const modes = [];
    for (const count of [0, 50, 50, 720]) {
      for (let i = 0; i < count; i++) {
        if (count === 720) detail.observe(16.7, 8);
        else detail.observe(40, 27);
      }
      effects.begin(frozen, true);
      const zoomed = { ...camera, pixelsPerRadian: 410, detail: detail.current };
      const cutoff = trails.beginTrains(7000, zoomed, detail.current.resolution);
      modes.push(cutoff >= train.birth);
    }
    // Invalidation moves the snapshots to the pool. Rebuilding must reuse them.
    effects.begin(frozen, true);
    trails.beginTrains(7000, { ...camera, refraction: 1 }, 1);
    checkStorage(2);
    renderPixels(cacheFrame(frozen));
    checkStorage(2);
    // After a prolonged close view, a new wide snapshot has to start
    // with direct geometry, including every row from the old image.
    effects.begin(frozen + 5, true);
    trails.beginTrains(7000, { ...camera, pixelsPerRadian: 540 }, 2);
    checkStorage(0);
    effects.begin(frozen + 5, true);
    if (trails.beginTrains(7000, camera, 1) !== -Infinity || !trails.report().endsWith('preparing cache'))
      throw Error('Stale wide snapshot after prolonged zoom');
    return { modes, restoredCache, localResponse, recovered, cacheSky, cached };
  }

  function checkRowReuse() {
    // Cross a staging-batch boundary, then retire separated rows
    // and re-use them in reverse order. Neighbouring live rows must
    // neither disappear nor receive another train's emission.
    trails.clearResidents();
    if (!trails.report().includes('0.0 MiB atlas · 0.0 MiB cache · 0.0 MiB total'))
      throw Error('Clearing mature trains must release their textures');
    const rows = Array.from({ length: 41 }, (_, i) => {
      const knots = track.map(p => ({ ...p, position: [p.position[0], 100, 15 + i] }));
      return makeTrain(knots);
    });
    function rowFrame(resident) {
      effects.begin(2, true);
      for (const item of rows) {
        if (resident) trails.matureTrain(item, 2, camera, width, height, 1);
        else trails.train(item, 2, camera, width, height, 1);
      }
      return renderPixels();
    }
    const directRows = rowFrame(false);
    const uploaded = rowFrame(true);
    if (!uploaded.some((v, i) => i % 4 !== 3 && v > 0) || !directRows.every((v, i) => v === uploaded[i]))
      throw Error('Batched train migration changed visible light');
    for (const i of [2, 3, 15, 29, 35, 36]) {
      trails.removeResident(rows[i]);
      rows[i] = makeTrain(rows[i].track);
    }
    const reused = rowFrame(true);
    if (!uploaded.every((v, i) => v === reused[i])) throw Error('Reused train rows damaged their neighbours');
  }

  function measureWidths() {
    // Use the production scene with a synthetic Stellarium camera pointed
    // at zenith. At fixed short-side FOV, rotating the screen cannot change
    // the width of a central train. Off-axis magnification should increase it.
    const zenith = { rotation: Float32Array.of(1,0,0,0,-1,0,0,0,-1), refraction: 0, visibility };
    const fov = Math.PI * 2 / 3;
    const scene = createMeteorScene({ glContext: gl, core: { fov } }, { meteorCamera: () => zenith });
    scene.setAppearance(visualObserver);
    function trainWidth(w, h, angle = 0) {
      canvas.width = w;
      canvas.height = h;
      const lens = Math.min(w, h) / (2 * Math.tan(fov / 4));
      zenith.x = lens / w;
      zenith.y = lens / h;
      const c = Math.cos(angle), s = Math.sin(angle);
      const knots = track.map((k, i) => {
        const along = 7 * (i - 2);
        return { ...k, initialSpread: 0.255, vapor: 1,
          position: [100 * s + along * c, 0, 100 * c - along * s] };
      });
      const streak = { track: knots, bounds: trainBounds({ track: knots }), birth: 0,
        duration: 600, end: 600, spanEnds: Float32Array.of(600,600,600,600), times: knots.map(k => k.depositedAt) };
      streak.atlas = compactTrain(streak).data;
      gl.clear(gl.COLOR_BUFFER_BIT);
      const trains = new TrainHistory();
      trains.add(streak);
      const drawn = scene.prepare({ time: 60, active: [], trains }, true, w, h, 1, fullDetail);
      if (!drawn) throw Error('Missing train in aspect ratio check');
      composite(drawn);
      const pixels = new Uint8Array(16 * 16 * 4);
      const x = Math.round(w / 2 + lens * Math.tan(angle / 2));
      gl.readPixels(x - 8, h / 2 - 8, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0, moment = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const intensity = pixels[i] + pixels[i+1] + pixels[i+2];
        sum += intensity;
        moment += intensity * (Math.floor(i / 64) - 7.5) ** 2;
      }
      return Math.sqrt(moment / sum);
    }
    const widths = [trainWidth(300, 300), trainWidth(300, 600), trainWidth(600, 300),
      trainWidth(600, 300, 80 * Math.PI / 180)];
    scene.dispose();
    return widths;
  }

  const result = { ...measureWakes(), ...measurePrompt(), ...measureColumn(), ...measureCache() };
  checkRowReuse();
  gl.deleteFramebuffer(target);
  effects.dispose();
  result.widths = measureWidths();
  display.dispose();
  result.error = gl.getError();
  return result;
}
