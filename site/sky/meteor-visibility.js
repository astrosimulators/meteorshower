// SPDX-License-Identifier: AGPL-3.0-only
import { fluxMagnitude } from './photometry.js';
import { extinctionAt } from './extinction.js';
import { apparentHeight } from './refraction.js';
import { clamp, mix } from '../math.js';

// The square sky map and a finer patch of lunar glare share one texture.
// The next row holds Stellarium's smooth point response to display magnitude,
// sampled before sizing the sprite and quantizing its opacity.
// Keep the original 48 samples per unit radius and cover the dip of
// the refracted Earth limb even at the highest supported elevation.
export const skySide = 103;
export const skyRadius = (skySide - 1) / 96;
export const moonSide = 81;
export const moonRadius = 0.08; // in stereographic disk coordinates
export const curveSize = 256;
export const curveStart = -5.75;
export const curveStep = 0.05;

// The static rows below the zoom curve contain dark/local threshold ratios.
// Row zero represents a point. The other rows span ~2 arcsec to 4.7°
// Gaussian sigma in half octaves, independent of display sampling.
export const contrastRows = 28;
export const contrastStep = 0.1; // magnitudes of point-source penalty
export const minSigma = 1e-5; // radians
export const sigmaStep = 0.5; // octaves

function sample(map, side, x, y) {
  const u = (1 + x) * (side - 1) / 2;
  const v = (1 + y) * (side - 1) / 2;
  const i = clamp(Math.floor(u), 0, side - 2);
  const j = clamp(Math.floor(v), 0, side - 2);
  const at = j * side + i;
  const below = at + side;
  return mix(mix(map[at], map[at + 1], u - i),
    mix(map[below], map[below + 1], u - i), v - j);
}

function sampleCurve(data, position) {
  const index = clamp(position, 0, curveSize - 1);
  const low = Math.min(curveSize - 2, Math.floor(index));
  return mix(data[low], data[low + 1], index - low);
}

const offDisk = 3;

export class MeteorVisibility {
  sky = new Float32Array(skySide * skySide);
  moon = new Float32Array(moonSide * moonSide);
  moonCenter = new Float32Array([offDisk, offDisk]);
  curve = new Float32Array(curveSize);
  contrast = new Float32Array(curveSize * contrastRows);
  refraction = 0;
  horizonZ = 0; // Apparent vertical cosine.
  extinctionSite = extinctionAt(0);

  get hasMoon() { return this.moonCenter[0] !== offDisk; }

  update(engine, pointer, toneRevision, skyRevision) {
    if (this.skyRevision === skyRevision && this.toneRevision === toneRevision) return;
    if (this.referenceOffset === undefined) {
      this.referenceOffset = engine._prototype_target_contrast(pointer, curveSize, contrastRows,
        contrastStep, minSigma, sigmaStep);
      this.contrast.set(new Float32Array(engine.HEAPF64.buffer, pointer, this.contrast.length));
    }
    if (this.skyRevision !== skyRevision) {
      this.extinctionSite = extinctionAt(engine.core.observer.elevation / 1000);
      const readMap = (map, side, x, y, radius) => {
        engine._prototype_visibility_sky(pointer, side, x, y, radius);
        map.set(new Float32Array(engine.HEAPF64.buffer, pointer, map.length));
      };
      readMap(this.sky, skySide, 0, 0, skyRadius);
      if (engine._prototype_visibility_moon(pointer)) {
        this.moonCenter.set(new Float32Array(engine.HEAPF64.buffer, pointer, 2));
        readMap(this.moon, moonSide, ...this.moonCenter, moonRadius);
      } else {
        this.moonCenter.fill(offDisk);
      }
      this.skyRevision = skyRevision;
    }
    if (this.toneRevision !== toneRevision) {
      engine._prototype_visibility_curve(pointer, curveSize, curveStart, curveStep);
      this.curve.set(new Float32Array(engine.HEAPF64.buffer, pointer, curveSize));
      this.toneRevision = toneRevision;
    }
  }

  // Physical positions are geometric. The sky map, projected cache and
  // screen use apparent directions, so refract once before the lookup.
  offset(x, y, z) {
    if (this.refraction > 0) z = apparentHeight(Math.sqrt(x * x + y * y), z, this.refraction);
    const norm = Math.sqrt(x * x + y * y + z * z);
    const scale = 1 / (norm + Math.max(-0.5 * norm, z));
    const u = x * scale, v = y * scale;
    const du = u - this.moonCenter[0], dv = v - this.moonCenter[1];
    if (Math.max(Math.abs(du), Math.abs(dv)) < moonRadius)
      return sample(this.moon, moonSide, du / moonRadius, dv / moonRadius);
    return sample(this.sky, skySide, clamp(u / skyRadius, -1, 1), clamp(v / skyRadius, -1, 1));
  }

  // Match the first contrast row used by the GPU. The one-column
  // reference is an exposure offset, not additional extinction.
  pointGain(offset) {
    return sampleCurve(this.contrast, (offset - this.referenceOffset) / contrastStep);
  }

  response(flux, offset) {
    if (flux <= 0) return 0;
    const mag = fluxMagnitude(flux) + offset;
    return sampleCurve(this.curve, (mag - curveStart) / curveStep);
  }
}
