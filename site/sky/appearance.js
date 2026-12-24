// SPDX-License-Identifier: AGPL-3.0-only
// One presentation profile per viewer. See docs/physics-audit.md for the
// evidence behind the response shape and the limits of this calibration.
export const visualObserver = Object.freeze({
  sceneStops: 0.30,          // Linear-light lift near black, rolling off at white.
  nightExponent: 0.33,       // Terrain detail below the 0.25 lux reference.
  catalogBrightness: 0.70,   // Gaia calibration relative to the diffuse atlas.

  // Zero bypasses chromatic adaptation, color loss and the visual detection
  // roll-off on short lines. A camera would still need a sensor and shutter.
  eyeWeight: 1,
  recognitionSlope: Math.log2(2.94),
  saturationRatio: 0.25,
  pointLux: 3.6e-7,         // Dark-field midpoint, V ≈ +2.1.
  motionScale: 16 * Math.PI / 180, // Angular pooling scale in radians/s.
  surfaceLight: 0.010,      // Broad-field reference in cd/m².
  darkChroma: 0.06,         // Residual broad-field color at low light.
});

// Map x = signal / threshold to u = x / (1 + x). The same samples feed
// native points and surfaces, CPU tips and GPU spans. Include both endpoints
// so neither very bright flashes nor vanishing signals require a cutoff.
export const responseSamples = 256;
export function colorResponse(profile) {
  const { recognitionSlope, saturationRatio, eyeWeight } = profile;
  return Float32Array.from({ length: responseSamples }, (_, i) => {
    const u = i / (responseSamples - 1);
    const odds = u ** recognitionSlope;
    const recognition = odds / (odds + (1 - u) ** recognitionSlope);
    const saturation = u / (u + saturationRatio * (1 - u));
    return 1 - eyeWeight * (1 - recognition * saturation);
  });
}

function validate(profile) {
  const { eyeWeight, darkChroma, catalogBrightness } = profile;
  if (!Object.keys(visualObserver).every(key => Number.isFinite(profile[key])) ||
      eyeWeight < 0 || eyeWeight > 1 || darkChroma < 0 || darkChroma > 1 || catalogBrightness < 0 ||
      [profile.nightExponent, profile.pointLux, profile.motionScale, profile.surfaceLight,
        profile.recognitionSlope, profile.saturationRatio].some(value => value <= 0)) {
    throw RangeError('Invalid scene appearance');
  }
}

// The native engine owns the fixed table. The WASM view is transient since
// subsequent allocations can grow the heap. No copies on the render path.
export function applyAppearance(engine, screen, milkyWay, profile) {
  validate(profile);
  const response = colorResponse(profile);
  const pointer = engine._prototype_set_observer(response.length, profile.pointLux,
    profile.motionScale, profile.surfaceLight, profile.darkChroma);
  if (!pointer) throw Error('Observer table does not match sky engine');
  new Float32Array(engine.HEAPF64.buffer, pointer, response.length).set(response);
  screen.setAppearance(profile);
  milkyWay.catalogBrightness = profile.catalogBrightness;
  engine.core.landscapes.night_exponent = profile.nightExponent;
  return response;
}

// Instrument sampling affects point detection and the rate integral.
// Keep final scene exposure independent. Preserve both calibrated endpoints
// while avoiding a sensitivity step when resizing a desktop window.
export function configureSampling(core) {
  core.star_linear_scale = 0.74;
  const touch = window.matchMedia('(pointer: coarse)');
  function update() {
    const t = touch.matches ? 0 : Math.max(0, Math.min(1, (innerWidth - 640) / 160));
    const exposure = 2.15 + (1.98 - 2.15) * t * t * (3 - 2 * t);
    if (core.exposure_scale !== exposure) core.exposure_scale = exposure;
  }
  update();
  touch.addEventListener('change', update);
  window.addEventListener('resize', update);
  return () => {
    touch.removeEventListener('change', update);
    window.removeEventListener('resize', update);
  };
}
