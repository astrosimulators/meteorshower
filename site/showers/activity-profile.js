// SPDX-License-Identifier: AGPL-3.0-only
import { minute, solarLongitude } from '../sky/observing.js';

// Return records use absolute UT milliseconds. Angular widths and slopes
// use *differences* in solar longitude, never an absolute longitude of date.
export function offsetByLongitude(time, degrees) {
  const target = solarLongitude(time) + degrees;
  let result = time;
  for (let i = 0; i < 5; i++) result += (target - solarLongitude(result)) * 1440 * minute;
  return Math.round(result);
}

// Jenniskens double exponentials. Each component is [ZHR, B rise, B fall]
// with B in log10(ZHR) per degree. Only the narrow core gets a core change.
export function season(center, components, peak, coreChange = 0) {
  const longitude = solarLongitude(center);
  const sum = components.reduce((total, [rate]) => total + rate, 0);
  const scale = peak ?? sum;
  return {
    center,
    rate(time) {
      const degrees = solarLongitude(time) - longitude;
      let value = 0, adjustment = 0;
      for (let i = 0; i < components.length; i++) {
        const [rate, rise, fall] = components[i];
        const weight = 10 ** (-Math.abs(degrees) * (degrees < 0 ? rise : fall));
        value += rate * weight;
        if (i === 0) adjustment = coreChange * weight;
      }
      return scale * (value / sum) + adjustment;
    },
  };
}

// Tabulated totals take precedence inside their coverage. A null endpoint
// joins the underlying profile at that instant, with no extrapolation.
export function series(reference, points) {
  if (points.length < 3 || points[0][1] !== null || points.at(-1)[1] !== null) {
    throw new RangeError('Activity series must join the underlying rate on both sides');
  }
  const [crest, total] = points.reduce((best, point) => point[1] > best[1] ? point : best);
  return {
    time: reference + crest * minute, total,
    points: points.map(([offset, rate]) => [reference + offset * minute, rate]),
  };
}

function overlay(background, series) {
  const points = series.map(([time, total]) => [time, total ?? background(time)]);
  return time => {
    if (time <= points[0][0] || time >= points.at(-1)[0]) return background(time);
    let low = 0, high = points.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (time < points[mid][0]) high = mid;
      else low = mid;
    }
    const [a, start] = points[low], [b, end] = points[high];
    return start + (end - start) * ((time - a) / (b - a));
  };
}

// Pulse widths are half widths of the excess above the underlying rate.
// Published durations for a *total* threshold need a separate conversion
// on each side, since the underlying shower may be asymmetric.
export function pulse(time, total, rise, fall = rise, shape = 'exponential') {
  return { time, total, rise, fall, shape };
}

// A measured ratio refers to the local profile before adding any pulses.
// Resolve it once at the crest, so the supplied width describes excess flux.
export function relativePulse(time, factor, halfWidth) {
  return { time, factor, rise: halfWidth, fall: halfWidth, shape: 'gaussian' };
}

const gaussianWeight = x => 2 ** (-(x * x));

function weightFunction(part, background) {
  const { time, total, shape, angular, threshold } = part;
  if (part.trails) {
    const mixture = offset => part.trails.reduce((sum, [center, strength]) =>
      sum + strength * gaussianWeight((offset - center) / part.width), 0);
    const peak = mixture(0);
    return instant => mixture((instant - time) / minute) / peak;
  }
  const longitude = angular && solarLongitude(time);
  if (threshold !== undefined && shape !== 'gaussian') throw new RangeError('Expected a Gaussian duration');
  function width(span) {
    if (threshold === undefined) return Math.abs(span);
    const edge = angular ? offsetByLongitude(time, span) : time + span * minute;
    const fraction = (threshold - background(edge)) / (total - background(time));
    if (!(fraction > 0 && fraction < 1)) throw new RangeError('Threshold outside Gaussian span');
    return Math.abs(span) / Math.sqrt(-Math.log2(fraction));
  }
  const rise = width(-part.rise), fall = width(part.fall);
  return instant => {
    const delta = angular ? solarLongitude(instant) - longitude : (instant - time) / minute;
    const x = delta / (delta < 0 ? rise : fall);
    if (shape === 'gaussian') return gaussianWeight(x);
    if (shape === 'lorentzian') return 1 / (1 + x * x);
    return 2 ** -Math.abs(x);
  };
}

// Convert total rates and local ratios to excess above the same profile.
// Fit amplitudes together so a neighbour's wing is counted only once.
// The catalog's separate maxima are well separated (small cross terms).
function fitTotals(background, pulses) {
  const weights = pulses.map(part => weightFunction(part, background));
  const excess = pulses.map(({ time, total, factor }) => {
    const local = background(time);
    return factor === undefined ? total - local : (factor - 1) * local;
  });
  const amplitudes = excess.slice();
  if (pulses.length > 1) {
    const overlap = pulses.map(({ time }) => weights.map(weight => weight(time)));
    // Gauss–Seidel iteration. The diagonal weights are all one.
    const maxPasses = 16;
    for (let pass = 0; pass < maxPasses; pass++) {
      let change = 0;
      for (let i = 0; i < amplitudes.length; i++) {
        let value = excess[i];
        for (let j = 0; j < amplitudes.length; j++) {
          if (j !== i) value -= amplitudes[j] * overlap[i][j];
        }
        change = Math.max(change, Math.abs(value - amplitudes[i]));
        amplitudes[i] = value;
      }
      if (change < 1e-10) break;
      if (pass === maxPasses - 1) throw new RangeError('Activity peaks cannot be separated');
    }
  }
  if (amplitudes.some(value => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Inconsistent activity totals');
  }
  return time => {
    let rate = background(time);
    for (let i = 0; i < weights.length; i++) rate += amplitudes[i] * weights[i](time);
    return rate;
  };
}

export function compileProfile({ seasons, features }) {
  const samples = seasons.map(part => part.center);
  let rate = seasons.length === 1 ? seasons[0].rate
    : time => seasons.reduce((sum, part) => sum + part.rate(time), 0);
  const pulses = [];
  for (const feature of features) {
    if (feature.points) {
      samples.push(...feature.points.map(([time]) => time));
      rate = overlay(rate, feature.points);
    } else {
      if (feature.trails) {
        for (const [offset] of feature.trails) samples.push(feature.time + offset * minute);
      } else samples.push(feature.time);
      pulses.push(feature);
    }
  }
  return { samples, rate: pulses.length ? fitTotals(rate, pulses) : rate };
}
