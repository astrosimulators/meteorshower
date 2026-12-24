// SPDX-License-Identifier: AGPL-3.0-only
// Observer-space measurements shared by duration calibration and the split
// survey. No channel here samples display colors, view zoom or framebuffer alpha.
import { trainEmission as e } from '../site/meteor/train-emission.js';
import { observerExposure, observerSigma } from '../site/meteor/train-photometry.js';
import { magnitudeFlux, visualLimit } from '../site/sky/photometry.js';
import { skyIndex } from './afterglow-sky.mjs';

export const exposure = observerExposure;
const darkThreshold = magnitudeFlux(visualLimit);
export const windows = 40; // report a restricted mean over the first four seconds
const taps = [-2, -1, 0, 1, 2].map(k => [k, Math.exp(-0.5 * k * k)]);
const weightSum = taps.reduce((sum, [, weight]) => sum + weight, 0);
const resolution = observerSigma * Math.sqrt(8 * Math.LN2);

function meanLine(age, width, rise, rate) {
  // Exact integral of (1 - exp(-t/rise)) exp(-rate*t). Age is
  // measured at the beginning of an exposure, in the parcel frame.
  const end = Math.min(e.promptEnd, age + width);
  if (end <= 0 || age >= end) return 0;
  const start = Math.max(0, age);
  const fast = rate + 1 / rise;
  return ((Math.exp(-rate * start) - Math.exp(-rate * end)) / rate
    - (Math.exp(-fast * start) - Math.exp(-fast * end)) / fast) / width;
}

export function headEnd(solved) {
  const last = solved.samples.findLastIndex(p => p.flux >= darkThreshold);
  return solved.dt * (last < 0 ? solved.samples.length - 1 : last);
}

export function sightline(train) {
  const track = train?.track ?? [];
  let angle = 0, previous;
  const path = track.map(p => {
    const [x, y, z] = p.position;
    if (previous) {
      const [a, b, c] = previous;
      angle += Math.atan2(Math.hypot(y * c - z * b, z * a - x * c, x * b - y * a), x * a + y * b + z * c);
    }
    previous = p.position;
    return { p, angle, index: skyIndex(p.position) };
  });
  // Precompute a symmetric five-point Gaussian quadrature on the projected
  // track. Interpolate between irregularly spaced deposition knots.
  for (let i = 0; i < path.length; i++) {
    const weights = new Map();
    for (const [k, weight] of taps) {
      const at = path[i].angle + k * observerSigma;
      let j = i;
      while (j > 0 && path[j].angle > at) j--;
      while (j + 1 < path.length && path[j + 1].angle <= at) j++;
      const right = Math.min(path.length - 1, j + 1);
      const span = path[right].angle - path[j].angle;
      const fraction = span ? Math.max(0, (at - path[j].angle) / span) : 0;
      const w = weight / weightSum;
      weights.set(j, (weights.get(j) ?? 0) + w * (1 - fraction));
      if (fraction) weights.set(right, (weights.get(right) ?? 0) + w * fraction);
    }
    path[i].kernel = [...weights];
  }
  return path;
}

export function integrate(path, time, width, oxygen, metals, dust) {
  for (let i = 0; i < path.length; i++) {
    const point = path[i];
    const p = point.p;
    const age = time - p.depositedAt;
    point.gas = p.greenStrength * meanLine(age, width, p.greenRise, p.greenDecayRate);
    point.dust = p.redStrength * meanLine(age, width, e.redRise, Math.LN10 * e.redLogDecayRate);
    const magnesium = meanLine(age, width, e.delayedRise, e.delayedDecay + p.depletion);
    const low = meanLine(age, width, e.delayedRise, e.lowDecay + p.depletion);
    point.metal = (p.metalStrength - p.delayedMetal) * meanLine(age, width, e.metalRise, e.metalDecay)
      + p.delayedMetal * (magnesium + p.lowFraction * (low - magnesium));
  }
  for (let i = 0; i < path.length; i++) {
    let gas = 0, metal = 0, continuum = 0;
    for (const [j, w] of path[i].kernel) {
      gas += path[j].gas * w;
      continuum += path[j].dust * w;
      metal += path[j].metal * w;
    }
    oxygen[i] = gas;
    dust[i] = continuum;
    metals[i] = metal;
  }
}

// A dip is a difference measurement. Include uncertainty at both the
// summit and the valley. Use a local adaptation floor as well so a
// barely modulated bright line does not fragment into spurious lobes.
// The floor describes morphology, separately from detection against sky.
export function resolvedGaps(path, light, limits, minDepth) {
  const gaps = [];
  let left = -1;
  for (let i = 1; i < light.length - 1; i++) {
    if (light[i] <= light[i - 1] || light[i] < light[i + 1]) continue;
    if (left < 0) { left = i; continue; }
    let valley = left;
    for (let k = left + 1; k < i; k++) if (light[k] < light[valley]) valley = k;
    const weak = Math.min(light[i], light[left]);
    if (light[valley] > weak * minDepth || path[valley].angle - path[left].angle < resolution
        || path[i].angle - path[valley].angle < resolution) {
      if (light[i] > light[left]) left = i;
      continue;
    }
    const score = Math.min((light[left] - light[valley]) / Math.hypot(limits[left], limits[valley]),
      (light[i] - light[valley]) / Math.hypot(limits[i], limits[valley]));
    const peaks = Math.min(light[left] / limits[left], light[i] / limits[i]);
    gaps.push({ left, valley, right: i, score, peaks });
    left = i;
  }
  return gaps;
}

// Match the same valley in successive exposures. A different ripple
// elsewhere in the track one frame later cannot sustain a detection.
export function continuity(a, b, metric = 'score') {
  let best = 0;
  for (const first of a) {
    for (const second of b) {
      if (first.valley <= second.left || first.valley >= second.right
          || second.valley <= first.left || second.valley >= first.right) continue;
      best = Math.max(best, Math.min(first[metric], second[metric]));
    }
  }
  return best;
}

function thresholds(path, sky) {
  return Float64Array.from(path, p => 1 / sky.gain[p.index]);
}

// Same physical paths and clock windows in every sky. Treat 0.5 mag of
// modulation as a separate descriptive criterion, never as a noise estimate.
const depth = magnitudeFlux(0.5);
export function observe({ solved, deposition }, skies) {
  const path = sightline(deposition);
  const end = headEnd(solved);
  const oxygen = new Float64Array(path.length), metals = new Float64Array(path.length);
  const light = new Float64Array(path.length);
  const samples = skies.map(sky => ({
    limits: thresholds(path, sky), prior: [], priorDeep: [], duration: 0,
    peaks: 0, repeated: 0, single: 0, sustained: 0, deep: 0,
  }));
  if (!path.length) return samples;
  for (let tick = 0; tick < windows; tick++) {
    const time = end + tick * exposure;
    // Accumulate in the dust buffer, which integrate overwrites each tick.
    integrate(path, time, exposure, oxygen, metals, light);
    let brightest = 0;
    for (let i = 0; i < light.length; i++) {
      light[i] += oxygen[i] + metals[i];
      brightest = Math.max(brightest, light[i]);
    }
    // Every rise-decay product is past maximum by this age, including
    // the longest (0.74 s) oxygen lifetime. Even the half threshold fails.
    if (brightest < 0.5 && time - path.at(-1).p.depositedAt >= 0.8) break;
    for (const sample of samples) {
      const { limits } = sample;
      let best = 0;
      for (let i = 0; i < path.length; i++) best = Math.max(best, light[i] / limits[i]);
      if (best >= 1) sample.duration += exposure;
      const gaps = best < 0.5 ? [] : resolvedGaps(path, light, limits, depth);
      const deep = gaps.filter(({ left, valley, right }) =>
        light[valley] <= 0.4 * Math.min(light[left], light[right]));
      for (const gap of gaps) {
        sample.peaks = Math.max(sample.peaks, gap.peaks);
        sample.single = Math.max(sample.single, gap.score);
      }
      sample.repeated = Math.max(sample.repeated, continuity(sample.prior, gaps, 'peaks'));
      sample.sustained = Math.max(sample.sustained, continuity(sample.prior, gaps));
      sample.deep = Math.max(sample.deep, continuity(sample.priorDeep, deep));
      sample.prior = gaps;
      sample.priorDeep = deep;
    }
  }
  return samples;
}
