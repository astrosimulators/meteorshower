// SPDX-License-Identifier: AGPL-3.0-only
import { fainterMass } from '../meteor/meteor-sampling.js';
import { visibleFieldFraction } from './field-of-view.js';
import { curveStart, curveStep } from './meteor-visibility.js';

// A fading response is a weighted sum of sharp magnitude cutoffs. Use
// the midpoint of each non-flat interval to integrate the generated peak
// distribution without applying the observer's sky limit a second time.
function peakVisibility(distribution, visibility) {
  const { curve } = visibility;
  const cutoffs = [];
  for (let i = 1; i < curve.length; i++) {
    const drop = curve[i - 1] - curve[i];
    if (drop > 0) cutoffs.push({ mag: curveStart + (i - 0.5) * curveStep, drop });
  }
  return (x, y, z) => {
    const offset = visibility.offset(x, y, z);
    let weight = 0;
    for (const { mag, drop } of cutoffs)
      weight += drop * (1 - fainterMass(distribution, mag - offset) / distribution.total);
    return weight;
  };
}

// Only the visible fraction depends on the camera. A ZHR edit just scales
// the result. Include the actual lens and rotation, even across resizes.
export function createRateEstimate() {
  let previous;
  let fraction;
  return function perMinute({ rate, field, radiantAzimuth, flight }, camera) {
    const { distribution } = flight;
    if (rate <= 0 || !distribution.total) return 0;
    const { visibility, rotation, x, y, refraction } = camera;
    const inputs = [field, radiantAzimuth, distribution, visibility.toneRevision,
      visibility.skyRevision, x, y, refraction, ...rotation];
    if (!previous || inputs.some((value, index) => value !== previous[index])) {
      fraction = visibleFieldFraction(field, radiantAzimuth, camera, peakVisibility(distribution, visibility));
      previous = inputs;
    }
    return rate * 60 * fraction;
  };
}
