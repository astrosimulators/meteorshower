// SPDX-License-Identifier: AGPL-3.0-only
// Convert received light to local detection and color-recognition units.
// Only points have absolute V photometry. Line units come from durations,
// column amplitudes from the chemical model. See docs/physics-audit.md.
import { observerRow } from '../sky/visibility-texture.js';
import { responseSamples } from '../sky/appearance.js';
import { darkPointThreshold, fluxIlluminance } from '../sky/photometry.js';
import { referenceLux } from './train-photometry.js';

const lineThreshold = 10 * referenceLux; // Duration-based line threshold in point-equivalent lux.
const columnEquivalent = 1.5e-6; // Per unit column signal at 100 km, narrow and transverse.
const wakeFraction = 0.015;   // Effective fraction of received V at unit wake amplitude.

export function observerScales(profile, curve) {
  const { pointLux, motionScale } = profile;
  const point = fluxIlluminance(1) / pointLux;
  return {
    curve,
    pointScale: [point, 1 / (motionScale * motionScale), darkPointThreshold / pointLux, point * wakeFraction],
    // Line signals stay in detection units until color recognition. Changing
    // the point color calibration must never move the visibility threshold.
    lineScale: [lineThreshold / pointLux, columnEquivalent / lineThreshold, profile.eyeWeight],
  };
}

// Unfinished subspan and glare. Compute motion in the local sky frame,
// independent of screen scale, camera rotation and animation cadence.
export function movingChroma(observer, head, flux, gain) {
  const { curve, pointScale } = observer;
  const a = head.position, b = head.exposureStart;
  const u = 1 / Math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2);
  const v = 1 / Math.sqrt(b[0] ** 2 + b[1] ** 2 + b[2] ** 2);
  const dx = u * a[0] - v * b[0], dy = u * a[1] - v * b[1], dz = u * a[2] - v * b[2];
  const speed2 = head.interval > 0 ? (dx * dx + dy * dy + dz * dz) / (head.interval * head.interval) : 0;
  const signal = flux * pointScale[0] * gain / Math.sqrt(1 + speed2 * pointScale[1]);
  const floor = gain + (1 - gain) * pointScale[2];
  const at = (curve.length - 1) * signal / (signal + floor);
  const i = Math.min(Math.floor(at), curve.length - 2);
  return curve[i] + (curve[i + 1] - curve[i]) * (at - i);
}

// The final row of the existing visibility texture holds the same response
// as the sky engine. No extra texture, readback, or full-screen pass.
export const observerShader = `
uniform vec4 pointScale;
uniform vec3 lineScale;
float recognizeLight(float light, float gain, float darkThreshold) {
  float floorLight = mix(darkThreshold, 1.0, gain);
  float u = light / (light + floorLight);
  vec2 size = vec2(textureSize(visibilityTable, 0));
  vec2 at = vec2(0.5 + u * ${responseSamples - 1}.0, ${observerRow + 0.5});
  return textureLod(visibilityTable, at / size, 0.0).r;
}
// GPU counterpart to movingChroma above for completed spans.
float movingChroma(float flux, vec3 velocity, float gain) {
  float signal = flux * pointScale.x * inversesqrt(1.0 + dot(velocity, velocity) * pointScale.y);
  return recognizeLight(signal * gain, gain, pointScale.z);
}
float wakeChroma(float flux, float gain) {
  return recognizeLight(flux * pointScale.w * gain, gain, pointScale.z);
}

// One local exposure in units of the narrow line's detection threshold.
// A cubic approximates the Blackwell response around 1 (50%) and 1.62
// (~90%). Use it as a smooth weight on linear light, never a random switch.
// Recognition reads the same exposure before weighting, not the display RGB.
vec3 observeLine(vec3 light, float contrast, float gain) {
  float detected = smoothstep(0.0, 2.0, contrast);
  float chroma = recognizeLight(contrast * lineScale.x, gain, lineScale.x);
  return retainColor(light, chroma) * mix(1.0, detected, lineScale.z);
}

// Diffuse emission has a size-dependent contrast response but no absolute
// narrow-line calibration. Direct and cached columns use the same mapping.
float columnDetection(float signal, float gain) {
  return signal * lineScale.y * gain;
}

vec3 observeColumn(vec3 light, float contrast, float gain) {
  float chroma = recognizeLight(contrast * lineScale.x, gain, lineScale.x);
  return gain * retainColor(light, chroma);
}
`;
