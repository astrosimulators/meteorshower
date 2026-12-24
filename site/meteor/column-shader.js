// SPDX-License-Identifier: AGPL-3.0-only
import { glslFloat } from '../webgl-program.js';
import { trainEmission } from './train-emission.js';

// Late emission and transport in physical coordinates. All train passes
// evaluate this same model before projection into pixels or the cache.
export const columnModel = `
// Integrate K as the disturbed column starts to mix. Keep the measured
// prompt-light profile independent of the late transport parameters.
float physicalSpread(float expansion, float diffusion, float elapsed, out float exchange, out float mixed) {
  const float base = ${glslFloat(trainEmission.initialSigma)};
  const float quiet = ${glslFloat(trainEmission.quietDiffusion)};
  const float tau = ${glslFloat(trainEmission.mixingTime)};
  float age = max(0.0, elapsed - ${glslFloat(trainEmission.mixingStart)});
  mixed = rise(age, tau);
  float initial = mix(base, ${glslFloat(trainEmission.expandedSigma)}, expansion);
  float variance = mix(base * base, initial * initial, mixed);
  float transport = 2.0 * (quiet * elapsed + (diffusion - quiet) * max(0.0, age - tau * mixed));
  // Dimensionless exposure to ambient air. Diffusion across the hot
  // column adds to entrainment on the existing mixing time scale.
  exchange = elapsed / tau + transport / (initial * initial);
  return sqrt(variance + transport);
}

// Balance the column's finite exposure time and radial exchange. The
// Gaussian integral of n/(1 + n/nHalf) is C log(1 + vapor/C). Return
// the fraction of central depletion as well, to shape the bright rims.
float reactiveColumn(float vapor, float variance, float diffusion, float elapsed, out float depleted) {
  float capacity = ${glslFloat(trainEmission.exchangeScale)} * (variance / elapsed + 2.0 * diffusion);
  float x = vapor / capacity;
  depleted = x / (1.0 + x);
  return x < 0.001 ? vapor * (1.0 - 0.5 * x) : capacity * log(1.0 + x);
}

float columnYield(float vapor) {
  float x = vapor / ${glslFloat(trainEmission.columnKnee)};
  float light = ${glslFloat(trainEmission.columnGain)} * sqrt(x / (1.0 + sqrt(1.0 + x)));
  return light * inversesqrt(1.0 + light);
}

// Recombination draws on the charged inventory. Ambient chemistry
// uses all vapor with a local limit on access to oxidant.
vec2 columnSources(float vapor, float charged, float variance, float diffusion, float exchange,
                   vec2 chemistry, float elapsed, float duration, out float depleted) {
  // Approximate cooling and development of the recombination glow
  // with two serial relaxation steps of equal mean duration.
  float u = elapsed / ${glslFloat(trainEmission.recombinationStep)};
  float ready = max(0.0, 1.0 - (1.0 + u) * exp(-u));
  float decayTime = mix(${glslFloat(trainEmission.slowPlasmaDecay)}, ${glslFloat(trainEmission.fastPlasmaDecay)}, chemistry.x);
  float recombination = columnYield(charged) * ${glslFloat(trainEmission.recombinationScale)}
    * ready * exp(-elapsed / decayTime);
  // Integrate the mixed fraction using the mean exchange rate.
  float contact = elapsed * (exchange < 0.001 ? 0.5 * exchange : 1.0 - (1.0 - exp(-exchange)) / exchange);
  float rate = mix(${glslFloat(trainEmission.minContactRate)}, ${glslFloat(trainEmission.maxContactRate)}, chemistry.y);
  float available = rise(rate * contact, ${glslFloat(trainEmission.continuumRise)});
  float loss = mix(${glslFloat(trainEmission.minLoss)}, ${glslFloat(trainEmission.maxLoss)}, chemistry.x);
  float phase = elapsed / duration;
  // Bound the emitting inventory by the accessible fraction. The
  // oxidant affects both the onset and the sustained chemical yield.
  float supply = reactiveColumn(vapor, variance, diffusion, elapsed, depleted);
  float continuum = columnYield(supply * min(1.0, rate)) * ${glslFloat(trainEmission.continuumScale)} * available
    * exp(-loss * phase / ${glslFloat(trainEmission.continuumDecayFraction)});
  // Both reservoirs disappear with the same parcel. Fading only the
  // continuum would reveal the weaker blue emission again at expiry.
  float remaining = 1.0 - smoothstep(${glslFloat(trainEmission.columnFadeStart)}, 1.0, phase);
  return vec2(recombination, continuum) * remaining;
}

float rimOffset(float elapsed) {
  const float tau = ${glslFloat(trainEmission.splitTime)};
  const float speed = ${glslFloat(trainEmission.splitSpeed)};
  return 0.5 * speed * tau * rise(elapsed - ${glslFloat(trainEmission.splitStart)}, tau);
}
`;
