// SPDX-License-Identifier: AGPL-3.0-only
import { clamp, mix, smoothstep } from '../math.js';
import { glareThreshold, packColor, streak, trailStyle } from './meteor-light.js';

const maxGlareRadius = 128;
const tipMargin = 10;

// The atmosphere already received this meteor's light. Only its tip and
// screen-space glare need projection, including glare from outside the view.
export const headMargin = flux => flux > glareThreshold ? maxGlareRadius : tipMargin;

function segmentInView(start, end, viewport, margin = tipMargin) {
  return start && end && !(Math.max(start[0], end[0]) < -margin
    || Math.min(start[0], end[0]) > viewport.width + margin
    || Math.max(start[1], end[1]) < -margin
    || Math.min(start[1], end[1]) > viewport.height + margin);
}

function stroke(effects, start, end, rgb, alpha, width, chroma) {
  if (alpha <= streak.cutoff) return;
  // Bring faint spans to zero before dropping them from the draw batch.
  const opacity = clamp(alpha) * smoothstep(streak.cutoff, streak.fullAlpha, alpha);
  effects.stroke(start[0], start[1], end[0], end[1], rgb, opacity, width, chroma);
}

// Bloom responds to the exposed head, including the brightness dip
// between two failures. Keep extra screen light out of sky and ground lux.
function drawGlare(point, head, visibility, { width, height, effects }) {
  const flux = head.flux * head.pointGain;
  const excess = Math.max(0, flux - glareThreshold);
  if (!excess) return;
  const strength = excess / (excess + 1260) * head.contrast * visibility.response(flux, visibility.referenceOffset);
  if (!strength) return;
  const radius = Math.min(maxGlareRadius, 8 + 1.30 * Math.sqrt(excess));
  if (point[0] < -radius || point[0] > width + radius
      || point[1] < -radius || point[1] > height + radius) return;
  effects.glow(point[0], point[1], radius, 0xffffff, packColor(...head.color), strength,
    head.chroma);
}

// The GPU owns completed spans. Submit the fractional endcap up to the
// interpolated head used by Stellarium, plus the screen-space fireball glare.
export function queueMeteorHeadEffects(meteor, age, visibility, projectVisible, viewport, head) {
  const along = age / meteor.dt;
  const current = Math.floor(along);
  const canGlare = head.flux > glareThreshold;
  const position = along > current || canGlare ? projectVisible(head.position) : null;
  if (along > current) {
    const start = projectVisible(head.previous);
    if (segmentInView(start, position, viewport)) {
      const last = meteor.sampleCount - 1;
      const middle = (along + current) / 2;
      const style = trailStyle(head.previousFlux, head.instantFlux, middle, last);
      const a = head.previous, b = head.position;
      const offset = visibility.offset(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
      const weight = head.contrast * visibility.response(style.receivedFlux, offset);
      const gain = visibility.pointGain(offset);
      const exposure = -Math.expm1(-streak.exposure * Math.sqrt(style.flux * gain)) * weight * style.taper;
      if (exposure > streak.cutoff) {
        const chroma = viewport.effects.pointChroma(head, style.receivedFlux, gain);
        const glow = packColor(...head.color);
        const retention = 1 - streak.coreClip * smoothstep(0, streak.coreStops, style.brightness);
        const width = streak.width * Math.sqrt(style.taper);
        stroke(viewport.effects, start, position, glow,
          exposure * mix(streak.haloMin, streak.haloMax, clamp(style.brightness / streak.haloStops)), width * streak.haloWidth, chroma);
        stroke(viewport.effects, start, position, glow, exposure, width, chroma * retention);
      }
    }
  }
  if (canGlare && position) drawGlare(position, head, visibility, viewport);
}
