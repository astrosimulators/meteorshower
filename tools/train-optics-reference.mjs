// SPDX-License-Identifier: AGPL-3.0-only
import { promptExposure, trainDisplay } from '../site/meteor/train-display.js';
import { columnWeights, coefficients } from '../site/meteor/spectral-basis.js';
import { transmission, opticalPath, extinctionAt } from '../site/sky/extinction.js';
import { mix, smoothstep } from '../site/math.js';
import { linear, reference } from '../site/sky/meteor-optics.js';
import { packColor } from '../site/meteor/meteor-light.js';
import { columnYield, trainEmission as e } from '../site/meteor/train-emission.js';

const rise = (age, scale) => -Math.expm1(-Math.max(0, age) / scale);
export function oxygenLight(segment, age, source = segment) {
  return source.greenStrength * rise(age, segment.greenRise)
    * Math.exp(-age * segment.greenDecayRate);
}

export function promptLines(segment, age, source = segment) {
  if (age <= 0 || age >= e.promptEnd) return { green: 0, red: 0, metal: 0, cooled: 0, lowLight: 0, signal: 0 };
  const green = oxygenLight(segment, age, source);
  const red = source.redStrength
    * rise(age, e.redRise) * 10 ** (-e.redLogDecayRate * age);
  const cooling = rise(age, e.delayedRise);
  const magnesium = Math.exp(-(e.delayedDecay + segment.depletion) * age);
  const low = Math.exp(-(e.lowDecay + segment.depletion) * age);
  const delayed = source.delayedMetal * cooling * mix(magnesium, low, segment.lowFraction);
  const metal = (source.metalStrength - source.delayedMetal) * rise(age, e.metalRise)
    * Math.exp(-e.metalDecay * age) + delayed;
  const lag = e.delayedRise + segment.coolingTime;
  const thermalAge = age - lag * rise(age, lag);
  const lowLight = source.delayedMetal * cooling * low * segment.lowFraction;
  const cooled = (delayed - lowLight) * rise(thermalAge, 1 / e.excitationLoss);
  return { green, red, metal, cooled, lowLight, signal: green + metal + red };
}

// Independent double-precision reference for column production. All
// times are local to one parcel. No projection or display threshold.
export function columnProfile(segment, age, duration) {
  const mixingAge = Math.max(0, age - e.mixingStart);
  const mixing = rise(mixingAge, e.mixingTime);
  const eddyTime = mixingAge - e.mixingTime * mixing;
  const transport = 2 * (e.quietDiffusion * age + (segment.diffusion - e.quietDiffusion) * eddyTime);
  const variance = mix(e.initialSigma ** 2, segment.initialSpread ** 2, mixing) + transport;
  const spreadKm = Math.sqrt(variance);
  if (!segment.vapor || age <= 0 || age >= duration) return { spreadKm, recombination: 0, continuum: 0 };

  const u = age / e.recombinationStep;
  const ready = -Math.expm1(-u) - u * Math.exp(-u);
  const decayTime = mix(e.slowPlasmaDecay, e.fastPlasmaDecay, segment.loss);
  const recombination = columnYield(segment.vapor * segment.ionYield) * e.recombinationScale
    * ready * Math.exp(-age / decayTime);
  const exchange = age / e.mixingTime + transport / segment.initialSpread ** 2;
  const contact = age * (1 + Math.expm1(-exchange) / exchange);
  const capacity = e.exchangeScale * (variance / age + 2 * segment.diffusion);
  const reactive = capacity * Math.log1p(segment.vapor / capacity);
  const loss = mix(e.minLoss, e.maxLoss, segment.loss);
  const fraction = age / duration;
  const rate = mix(e.minContactRate, e.maxContactRate, segment.oxidant);
  const continuum = columnYield(reactive * Math.min(1, rate)) * e.continuumScale
    * rise(rate * contact, e.continuumRise) * Math.exp(-loss * fraction / e.continuumDecayFraction);
  const remaining = 1 - smoothstep(e.columnFadeStart, 1, fraction);
  return { spreadKm, recombination: recombination * remaining, continuum: continuum * remaining };
}

// Signal and hue at the reference exposure, before the two spatial
// profiles, transmission of the column and pixel coverage are applied.
const floor = linear(reference);
const exposure = strength => linear(reference + (1 - reference) * strength) - floor;
const encode = light => (1.055 * (light + floor) ** (1 / 2.4) - 0.055 - reference) / (1 - reference);
const visible = signal => smoothstep(trainDisplay.cutoff, trainDisplay.fullAlpha, signal);

// Independent quadrature, without the renderer's cached rows or interpolation.
function component(name, path, channel) {
  const weights = columnWeights[name];
  let sum = 0;
  for (let i = 0; i < weights.length; i += 4)
    sum += weights[i+1+channel] * transmission(path, coefficients[weights[i]]);
  return sum;
}

export function columnLight(recombination, continuum, i, path = [0, 0, 0]) {
  const total = recombination + continuum;
  return total > 0 ? trainDisplay.columnLuminance * (exposure(recombination) + exposure(continuum)) *
    mix(component('plasma', path, i), component('chemistry', path, i), continuum / total) : 0;
}

const vertical = opticalPath(1, extinctionAt(0));
export function lineTint(segment, age, path = vertical) {
  const { green, red, metal, cooled, lowLight } = promptLines(segment, age);
  const rgb = [0,0,0];
  for (const [name, light] of [['oxygen', green], ['dust', red], ['metal', metal-lowLight-cooled],
    ['low', lowLight], ['delayed', cooled]]) {
    if (light === 0) continue;
    const color = [0,1,2].map(i => component(name, path, i));
    const y = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
    for (let i = 0; i < 3; i++) rgb[i] += light * color[i] / y;
  }
  const lift = Math.max(0, -Math.min(...rgb));
  const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] + lift;
  return rgb.map(v => (v + lift) / Math.max(1e-12, y));
}

export function trainProfile(segment, age, duration) {
  if (age <= 0 || age >= duration) return null;
  const prompt = promptLines(segment, age, promptExposure(segment)).signal;
  const { spreadKm, recombination, continuum } = columnProfile(segment, age, duration);
  const fade = smoothstep(0, Math.min(0.4, duration * 0.1), duration - age);
  const line = Math.min(1, prompt) * fade;
  const column = (recombination + continuum) * fade;
  if (line <= trainDisplay.cutoff && column <= trainDisplay.cutoff) return null;
  const strength = line * visible(line);
  const tint = lineTint(segment, age);
  if (column <= trainDisplay.cutoff) {
    const peak = Math.max(...tint);
    return { color: packColor(...tint.map(v => Math.sqrt(v / peak))), alpha: strength, spreadKm };
  }
  const light = tint.map((v, i) => trainDisplay.lineLuminance * v * exposure(strength)
    + visible(column) * columnLight(recombination * fade, continuum * fade, i));
  const alpha = encode(Math.max(...light));
  const rgb = light.map(c => reference + (1 - reference) * encode(c) / alpha);
  return { color: packColor(...rgb), alpha, spreadKm };
}
