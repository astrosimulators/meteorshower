// SPDX-License-Identifier: AGPL-3.0-only
// Conservative simulation-time bounds for the worker, atlas and renderer.
// Never retire light based on a temporary change in sky or field of view.
import { promptExposure, trainDisplay } from './train-display.js';
import { trainEmission } from './train-emission.js';

const { cutoff } = trainDisplay;

// Endpoint amplitudes interpolate linearly. For an upper bound ignore
// the rise, take the brightest fast mixture and delayed metal separately,
// and use the longest lifetime in each group anywhere along the span.
const fastRate = Math.min(trainEmission.redLogDecayRate * Math.LN10, trainEmission.metalDecay);
const fastCeiling = p => p.greenStrength + p.redStrength + (p.metalStrength - p.delayedMetal);

export function promptExpiry(a, b) {
  const { lowDecay, promptEnd } = trainEmission;
  const slowRate = lowDecay + Math.min(a.depletion, b.depletion);
  const left = promptExposure(a), right = promptExposure(b);
  const fast = Math.max(fastCeiling(left), fastCeiling(right));
  const slow = Math.max(left.delayedMetal, right.delayedMetal);
  if (fast + slow <= cutoff) return b.depositedAt;
  const rate = Math.min(a.greenDecayRate, b.greenDecayRate, fastRate);
  const fastEnd = fast > cutoff ? Math.log(fast / cutoff) / rate : 0;
  const slowEnd = slow > cutoff ? Math.log(slow / cutoff) / slowRate : 0;
  // When both are individually below cutoff, the other term can
  // still contribute. Bound that excess with the slower decay rate.
  const end = Math.max(fastEnd, slowEnd);
  const excess = fastEnd > slowEnd ? slow * Math.exp(-slowRate * end) : fast * Math.exp(-rate * end);
  const tail = Math.log1p(excess / cutoff) / Math.min(rate, slowRate);
  return b.depositedAt + Math.min(end + tail, promptEnd);
}

export function trainLifetime(track, { duration, persistent }) {
  // Move to the resident atlas once deposition is complete and prompt-only
  // ends have faded. Intrinsic bounds keep this independent of zoom or glare.
  let residentAge = track.at(-1).depositedAt + 1;
  const lateGain = trainEmission.recombinationScale + trainEmission.continuumScale;
  // Both phases can radiate at once. Invert their summed upper bound
  // before display compression once for the entire train.
  const y = (cutoff / (lateGain * trainEmission.columnGain)) ** 2;
  const minimumColumn = trainEmission.columnKnee * y * (y + 2);
  let promptEnd = -Infinity;
  const spanEnds = [];
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1], b = track[i];
    const end = Math.min(promptExpiry(a, b), b.depositedAt + duration);
    if (end > b.depositedAt) promptEnd = Math.max(promptEnd, end);
    if (Math.max(a.vapor, b.vapor) > minimumColumn) {
      spanEnds.push(b.depositedAt + duration);
    } else {
      spanEnds.push(end > b.depositedAt ? end : a.depositedAt);
      residentAge = Math.max(residentAge, end);
    }
  }
  if (!persistent && promptEnd === -Infinity) return null;
  return { track, spanEnds, persistent, duration, residentAge, promptEnd, end: Math.max(...spanEnds) };
}

// Bound emission before the sky composite. The local decay and rise factors
// never exceed their respective maxima, and the terminal fade is monotone.
export function trainCanGlow(light, age) {
  const young = Math.max(0, age - light.last);
  const fraction = young / light.duration;
  if (fraction >= 1) return false;
  if (age < light.promptEnd) return true;
  const { columnFadeStart, continuumScale, continuumDecayFraction,
    recombinationScale, slowPlasmaDecay, minLoss } = trainEmission;
  const t = Math.max(0, (fraction - columnFadeStart) / (1 - columnFadeStart));
  const decay = light.peak * recombinationScale * Math.exp(-young / slowPlasmaDecay);
  const continuum = light.peak * continuumScale * Math.exp(-minLoss * fraction / continuumDecayFraction);
  return (decay + continuum) * (1 - t * t * (3 - 2 * t)) > cutoff * 0.995;
}
