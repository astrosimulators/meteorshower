// SPDX-License-Identifier: AGPL-3.0-only
// Exposure integration runs before projection. The atmospheric flash,
// stellar point renderer and in-flight streak all consume this same head.
import { mix } from '../math.js';
import { flightStride } from './meteor-batch.js';
import { displayMeteorFlux, promptDuration } from './meteor-light.js';

export function createFlightHead() {
  return { interval: 0, responseIndex: 0, contrast: 1, pointGain: 1, chroma: 0,
    emission: [0, 0, 0], receivedFlux: 0, receivedColor: [0, 0, 0],
    position: [0, 0, 0], previous: [0, 0, 0], exposureStart: [0, 0, 0], color: [0, 0, 0] };
}

// Integrate the piecewise-linear light curve over one centred exposure.
// A sub-frame flash then contributes even if no frame lands on its peak.
// Keep the instantaneous endpoint for joining the head to the GPU wake.
function expose(color, { samples, sampleCount, dt }, index, part, width, fade, emission) {
  const last = sampleCount - 1;
  const start = Math.max(0, index + part - width / 2);
  const end = Math.min(last, index + part + width / 2);
  if (emission) emission.fill(0);
  let dose = 0, r = 0, g = 0, b = 0;
  // Integrate each linear segment exactly. Weight the tint by the same
  // energy so a sub-frame flare retains its own colour at low refresh.
  const first = width ? Math.floor(start) : index;
  const stop = width ? Math.ceil(end) : index + 1;
  // Adjacent spans share an endpoint. Carry its decoded colour forward
  // while keeping the per-segment integration order unchanged.
  const initial = samples[first * flightStride + 4];
  let r0 = (initial >> 16) ** 2, g0 = ((initial >> 8) & 255) ** 2, b0 = (initial & 255) ** 2;
  let luminance = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
  for (let i = first; i < stop; i++) {
    const from = Math.max(start, i), to = Math.min(end, i + 1);
    const t = width ? (from + to) * 0.5 - i : part;
    const duration = width ? to - from : 1;
    const offset = i * flightStride + 3;
    let leftFlux = samples[offset], rightFlux = samples[offset + flightStride];
    if (fade) {
      leftFlux = displayMeteorFlux(fade, leftFlux, i * dt);
      rightFlux = displayMeteorFlux(fade, rightFlux, (i + 1) * dt);
    }
    if (emission) {
      // Accumulate signed RGB in the same exposure window as the direct
      // light. Weighting by received flux would apply extinction twice.
      for (let c = 0; c < 3; c++) {
        const at = offset + 2 + c;
        emission[c] += duration * mix(samples[at], samples[at + flightStride], t);
      }
    }
    const c1 = samples[offset + flightStride + 1];
    const left = duration * (1 - t) * leftFlux, right = duration * t * rightFlux;
    dose += left + right;
    // The atlas carries peak-normalized, square-root RGB. Undo that
    // encoding and normalize to unit luminance before adding V-band flux.
    const r1 = (c1 >> 16) ** 2, g1 = ((c1 >> 8) & 255) ** 2, b1 = (c1 & 255) ** 2;
    const w0 = left / luminance;
    luminance = 0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1;
    const w1 = right / luminance;
    r += w0 * r0 + w1 * r1;
    g += w0 * g0 + w1 * g1;
    b += w0 * b0 + w1 * b1;
    r0 = r1;
    g0 = g1;
    b0 = b1;
  }
  if (emission && width) for (let c = 0; c < 3; c++) emission[c] /= width;
  const peak = dose > 0 ? Math.max(r, g, b) : 1;
  color[0] = Math.sqrt(r / peak);
  color[1] = Math.sqrt(g / peak);
  color[2] = Math.sqrt(b / peak);
  return width ? dose / width : dose;
}

export function sampleFlight(meteor, age, head, frameSeconds = 0) {
  const { samples, sampleCount, dt } = meteor;
  const position = age / dt;
  if (position < 0 || position >= sampleCount - 1) return null;
  const index = Math.floor(position);
  const part = position - index;
  const offset = index * flightStride;
  // Sample a fixed exposure in flight time. The fractional wake endpoint
  // resets at each solver step and would make motion blur pulse.
  head.interval = Math.min(age, promptDuration);
  const start = (age - head.interval) / dt;
  const startIndex = Math.floor(start);
  const startOffset = startIndex * flightStride;
  for (let axis = 0; axis < 3; axis++) {
    const at = offset + axis;
    const from = startOffset + axis;
    head.position[axis] = mix(samples[at], samples[at + flightStride], part);
    head.exposureStart[axis] = mix(samples[from], samples[from + flightStride], start - startIndex);
    head.previous[axis] = samples[at];
  }
  // Only spans touching a presentation boundary need a second integration.
  // The worker always transfers the received signal, including both endpoints.
  const { envelope } = meteor;
  const width = frameSeconds / dt;
  const boundary = Math.floor(position - width / 2) * dt < envelope.onsetDuration
    || Math.ceil(position + width / 2) * dt > envelope.duration - envelope.endFadeDuration;
  const left = samples[offset + 3], right = samples[offset + flightStride + 3];
  head.previousFlux = boundary ? displayMeteorFlux(envelope, left, index * dt) : left;
  head.instantFlux = mix(head.previousFlux,
    boundary ? displayMeteorFlux(envelope, right, (index + 1) * dt) : right, part);
  head.receivedFlux = expose(head.receivedColor, meteor, index, part, width, null, head.emission);
  if (boundary) {
    const flux = expose(head.color, meteor, index, part, width, envelope);
    head.flux = width ? flux : head.instantFlux;
  } else {
    head.flux = width ? head.receivedFlux : head.instantFlux;
    for (let k = 0; k < 3; k++) head.color[k] = head.receivedColor[k];
  }
  return head;
}
