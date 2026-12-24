// SPDX-License-Identifier: AGPL-3.0-only
import { magnitudeFlux, fluxMagnitude } from '../sky/photometry.js';
import { clamp, smoothstep } from '../math.js';

// Seconds of prompt light shared by the exposed head and the start of the wake.
export const promptDuration = 0.018;
// Wing onset at the dark reference. Local masking can only raise it.
export const glareThreshold = 2 ** 4.7 - 1;

// The fractional span at the head is drawn on the CPU. At the next step
// the same span moves to the GPU atlas with identical exposure and width.
export const streak = Object.freeze({
  gain: 1.18, cutoff: 0.003, fullAlpha: 0.008, width: 0.72, exposure: 0.63, fadeEnd: 0.048, decay: 3.1,
  coreClip: 0.96, coreStops: 6.5,
  haloMin: 0.26, haloMax: 0.74, haloStops: 9, haloWidth: 2.1,
});

const stops = flux => Math.log2(1 + Math.max(0, flux));
export const packColor = (r, g, b) =>
  (Math.round(clamp(r) * 255) << 16) | (Math.round(clamp(g) * 255) << 8) | Math.round(clamp(b) * 255);

const brightBoundaryMagnitude = 5;
const brightBoundaryFlux = magnitudeFlux(brightBoundaryMagnitude);

export function flightEnvelope({ samples, startsAtEntry, peakIndex, dt }) {
  const last = samples.length - 1;
  // For an already bright first sample, blend in the displayed light at the
  // upper boundary of the model. Preserve the calculated energy and flares.
  const onsetDuration = startsAtEntry && samples[0].flux > brightBoundaryFlux
    ? Math.min(0.06 * (brightBoundaryMagnitude - fluxMagnitude(samples[0].flux)), 0.30, peakIndex * dt * 0.25)
    : 0;
  // A terminal step can span many magnitudes. Bound the fade using
  // the light across the last exposure, including the preceding sample.
  // The raw samples still supply the physical energy and deposited mass.
  const terminalFlux = Math.max(samples[last - 1].flux, samples[last].flux);
  const endFadeDuration = terminalFlux > brightBoundaryFlux
    ? Math.min(0.04 * (brightBoundaryMagnitude - fluxMagnitude(terminalFlux)), 0.12, (last - peakIndex) * dt)
    : 0;
  return { onsetDuration, endFadeDuration, duration: last * dt };
}

export function displayMeteorFlux({ onsetDuration, endFadeDuration, duration }, flux, age) {
  if (age < onsetDuration) return flux * smoothstep(0, onsetDuration, age);
  if (endFadeDuration > 0) {
    const remaining = duration - age;
    if (remaining < endFadeDuration) {
      const fade = smoothstep(0, endFadeDuration, remaining);
      return flux * fade * fade;
    }
  }
  return flux;
}

export function wakeDuration(meteor) {
  return 0.29 + clamp((stops(meteor.peak) - 1.0) / 9, 0, 2.25);
}

export function trailStyle(startFlux, endFlux, midpoint, last) {
  const receivedFlux = 0.5 * (startFlux + endFlux);
  const flux = streak.gain * receivedFlux;
  const edge = Math.min(midpoint, last - midpoint);
  const edgeLength = clamp(last * 0.12, 2, 13);
  return { flux, receivedFlux, brightness: stops(receivedFlux), taper: smoothstep(0, edgeLength, edge) };
}

// Hot gas fades rapidly. Keep the longer-lived line emission in
// the train atlas so a uniform wake cannot fill a real gap.
export function wakeStrength(style, speed) {
  const fast = smoothstep(36, 59, speed);
  const gain = 1 - fast * 0.90 * smoothstep(0, 4, style.brightness);
  const exposure = (1 - Math.exp(-streak.exposure * Math.sqrt(style.flux))) * style.taper;
  const contrast = 0.22 + 0.057 * Math.min(14, style.brightness) + 0.50 * smoothstep(8.5, 12, style.brightness);
  return exposure <= streak.cutoff ? 0 : gain * exposure * contrast;
}

// The tail multiplier can only decrease this exponential envelope. Keep
// the whole prompt interval and round outwards for GPU float precision.
// No dependence on the camera, meteor count or local sky contrast.
export function wakeDeadline(time, duration, brightest) {
  const decay = brightest > streak.cutoff
    ? duration * Math.log(brightest / streak.cutoff) / streak.decay : 0;
  return time + Math.min(duration, Math.max(streak.fadeEnd, decay)) + 0.0001;
}
