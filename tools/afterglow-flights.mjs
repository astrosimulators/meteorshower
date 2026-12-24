// SPDX-License-Identifier: AGPL-3.0-only
import { visualLimit } from '../site/sky/photometry.js';
import assert from 'node:assert/strict';
import { radians } from '../site/math.js';
import { brightestPossibleMagnitude } from '../site/meteor/meteor-environment.js';
import { solveFlight } from '../site/meteor/meteor-flight.js';
import {
  buildCountedMagnitudes, buildMeteorField, countedMagnitude, fainterMass, meteorFieldTarget,
} from '../site/meteor/meteor-sampling.js';
import { createShowerState } from '../site/showers/shower-state.js';

const { presets } = createShowerState();

export function* flights(id, degrees, magnitude, sampleSize, firstSeed = 190000) {
  const { stream, speed: entry, maximumMass, targetAltitude, r } = presets[id];
  const angle = degrees * radians;
  const field = buildMeteorField(0, r, angle, targetAltitude);
  const radiant = [Math.cos(angle), 0, Math.sin(angle)];
  const settings = { stream, entry, maximumMass, radiant, elevation: 0, showTrains: true };
  const distribution = buildCountedMagnitudes(visualLimit, r, brightestPossibleMagnitude(entry, maximumMass, 0));
  const start = fainterMass(distribution, -1) / distribution.total;
  // Common random numbers across comparisons. Keep only successful fits
  // and report every rejection. Never replace a fixed request with a fainter one.
  let state = 637523 + firstSeed;
  const uniform = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const counts = { attempts: 0, solved: 0 };
  while (counts.solved < sampleSize && counts.attempts < 20 * sampleSize) {
    const seed = firstSeed + counts.attempts++;
    const draw = uniform();
    const target = magnitude ?? countedMagnitude(distribution, () => start + (1 - start) * draw);
    const point = meteorFieldTarget(field, uniform(), uniform());
    const result = solveFlight({ seed, magnitude: target, point }, settings);
    if (!result || (magnitude === null && result.solved.magnitude > -1)) continue;
    counts.solved++;
    yield { ...result, attempt: counts.attempts };
  }
  assert.equal(counts.solved, sampleSize);
}
