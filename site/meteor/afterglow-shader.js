// SPDX-License-Identifier: AGPL-3.0-only
// Both live and resident spans evaluate this at the deposition midpoint.
// Atlas amplitudes and curves are shared by the brightness and color paths.
import { timeBase, riseScale, lifetimeScale, metalRootScale, depletionRange } from './meteor-gpu-layout.js';
import { metalScale, observerExposure, oxygenScale } from './train-photometry.js';
import { lineTransfer as transfer } from './train-display.js';
import { trainEmission as e } from './train-emission.js';
import { glslFloat } from '../webgl-program.js';

export const afterglow = `
#ifndef BAKE_TRAINS
vec2 unpackPair(float code, vec2 scales) {
  const float base = ${glslFloat(timeBase)};
  vec2 root = vec2(floor(code / base), mod(code, base)) / scales;
  return root * root;
}
vec3 metalState(float code) {
  vec3 state = unpackColor(code);
  state.y = (1.0 - state.y) / max(1.0 / 255.0, state.y);
  state.z = state.z * state.z * ${glslFloat(depletionRange)};
  return state;
}

// Oxygen, dust, early metal, delayed metal. Apply the same exposure as
// the CPU lifetime bound at each knot, before interpolation and decay.
vec4 knotLight(vec4 knot, out vec4 received) {
  vec2 metals = unpackPair(knot.w, vec2(${glslFloat(metalRootScale)}));
  // The packed metal pair shares a reversible shoulder. Rounding both
  // roots down keeps the sum strictly below its asymptote.
  float scale = ${glslFloat(metalScale)} / (${glslFloat(transfer.metal)}
    - ${glslFloat(transfer.metalShoulder)} * (metals.x + metals.y));
  received = vec4(knot.xz, metals * scale);
  vec2 x = knot.xz / ${glslFloat(oxygenScale)};
  vec2 exposed = log(1.0 + ${glslFloat(transfer.knee)} * x * inversesqrt(1.0 + x)) / ${glslFloat(transfer.compression)};
  return vec4(vec2(${glslFloat(transfer.oxygen)}, ${glslFloat(transfer.dust)})
    * min(vec2(${glslFloat(transfer.ceiling)}), exposed), metals);
}

// A causal box exposure. At onset the part before deposition is dark.
// Evaluate the instantaneous light and its exact trailing mean together
// without a frame history, even for a rapidly quenched oxygen line.
vec2 lineCurve(float age, float riseTime, float decay) {
  const float window = ${glslFloat(observerExposure)};
  vec2 rates = vec2(decay, decay + 1.0 / riseTime);
  vec2 tail = exp(-rates * age);
  vec2 integral = (exp(-rates * max(age - window, 0.0)) - tail) / rates;
  return max(vec2(0.0), vec2(tail.x - tail.y, (integral.x - integral.y) / window));
}

// Separate the instantaneous display envelope from the causal detector.
// All species must contribute to the same aperture before observation.
struct LineSample {
  vec3 tint;         // instantaneous, unit luminance
  float strength;    // instantaneous, compressed at deposition
  float meanLight;   // trailing illuminance / dark detection threshold
};
LineSample promptLines(vec4 a, vec4 b, vec2 states, float fraction, float elapsed, float columnX) {
  vec4 receivedA, receivedB;
  vec4 lightA = knotLight(a, receivedA);
  vec4 lightB = knotLight(b, receivedB);
  vec4 source = mix(lightA, lightB, fraction);
  vec4 received = mix(receivedA, receivedB, fraction);
  const vec2 scales = vec2(${glslFloat(riseScale)}, ${glslFloat(lifetimeScale)});
  vec2 times = mix(unpackPair(a.y, scales), unpackPair(b.y, scales), fraction);
  vec3 state = mix(metalState(states.x), metalState(states.y), fraction);

  // Each pair contains instantaneous brightness and mean received light.
  vec2 oxygen = lineCurve(elapsed, times.x, 1.0 / times.y);
  vec2 dust = lineCurve(elapsed, ${glslFloat(e.redRise)}, ${glslFloat(Math.LN10 * e.redLogDecayRate)});
  vec2 early = lineCurve(elapsed, ${glslFloat(e.metalRise)}, ${glslFloat(e.metalDecay)});
  vec2 magnesium = lineCurve(elapsed, ${glslFloat(e.delayedRise)}, ${glslFloat(e.delayedDecay)} + state.z);
  vec2 low = lineCurve(elapsed, ${glslFloat(e.delayedRise)}, ${glslFloat(e.lowDecay)} + state.z);
  vec2 cooling = mix(magnesium, low, state.x);
  float meanLight = dot(received, vec4(oxygen.y, dust.y, early.y, cooling.y));

  // Use the calibrated amplitude envelopes for display. Mixing their
  // compressed RGB would make a fixed spectrum change hue with distance.
  vec4 decay = vec4(oxygen.x, dust.x, early.x, cooling.x);
  float strength = dot(source, decay);
  vec4 light = received * decay;
  // The two reservoirs have already decayed. Partition their actual
  // remaining light. Cooling redistributes only the Mg-rich spectrum.
  float lag = ${glslFloat(e.delayedRise)} + state.y;
  float thermalAge = max(0.0, elapsed - lag * rise(elapsed, lag));
  float cooled = 1.0 - exp(-${glslFloat(e.excitationLoss)} * thermalAge);
  float mg = received.w * (1.0 - state.x) * magnesium.x;
  float lowLight = received.w * state.x * low.x;
  vec3 rgb = light.x * oxygenSpectrum(columnX) + light.y * dustSpectrum(columnX)
    + (light.z + mg * (1.0 - cooled)) * metalSpectrum(columnX) + lowLight * lowSpectrum(columnX);
  if (mg > 0.0) {
    // The transported Mg budget already includes V loss. Apply only
    // differential transmission to the unresolved broad component.
    rgb += mg * cooled * delayedSpectrum(columnX);
  }
  // Compress out-of-gamut lines only after the spectral sum.
  rgb -= min(0.0, min(rgb.r, min(rgb.g, rgb.b)));
  return LineSample(rgb / max(1e-12, luminance(rgb)), strength, meanLight);
}
#endif
`;
