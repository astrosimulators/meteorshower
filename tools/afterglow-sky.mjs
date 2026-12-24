// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extinctionAt, visualTransmission } from '../site/sky/extinction.js';
import { fluxIlluminance, magnitudeFlux } from '../site/sky/photometry.js';
import { observerSigma } from '../site/meteor/train-photometry.js';
import { radians } from '../site/math.js';

const conditions = [
  ['B1', 1], ['B4', 4], ['B6', 6], ['B8', 8],
  ['B1+moon', 1, 45], ['B6+moon', 6, 45], ['B1+twilight', 1, -30, -10],
];

export function surveySkies() {
  const directory = mkdtempSync(join(tmpdir(), 'meteor-sky-'));
  const binary = join(directory, 'sky');
  try {
    execFileSync('cc', ['-Iengine/src', 'tools/afterglow-sky.c', 'engine/src/skybrightness.c', 'engine/src/visibility.c', 'engine/src/scattering.c',
      'engine/src/night_sky.c', 'engine/src/celestial.c', 'engine/src/galactic.c', 'engine/src/algos/refraction.c',
      '-lm', '-o', binary], { cwd: new URL('../', import.meta.url) });
    return conditions.map(([name, bortle, moon = -30, sun = -30]) => {
      // These lunar cases are well above the horizon and in full night.
      const eyeLux = moon > 0 ? fluxIlluminance(magnitudeFlux(-12.74))
        * visualTransmission(Math.sin(moon * radians), extinctionAt(0)) : 0;
      const data = execFileSync(binary, [observerSigma, bortle, moon, sun, eyeLux].map(String));
      const gain = new Float32Array(data.buffer, data.byteOffset, 181 * 91);
      return { name, gain };
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
}

export function skyIndex([x, y, z]) {
  const alt = Math.round(Math.atan2(z, Math.hypot(x, y)) / radians);
  const az = Math.round(Math.atan2(Math.abs(x), y) / radians);
  return alt * 181 + az;
}
