// SPDX-License-Identifier: AGPL-3.0-only
// Sample the resolved flight into a bounded path and determine which
// luminous spans survive after the moving head has passed.
import { spectraAt, lineTransmission } from './spectral-transport.js';
import { maxTrainPoints } from './meteor-environment.js';
import { maximumBreakups } from './meteor-material.js';
import { apertureFactor, lineGeometry } from './train-photometry.js';
import { sampleAfterglow } from './train-source.js';
import { depositColumn, samplePersistence } from './train-persistence.js';
import { trainAtmosphere } from './train-atmosphere.js';
import { trainEmission } from './train-emission.js';
import { trainLifetime } from './train-lifetime.js';

export function createMeteorTrain(meteor, { random = Math.random, atmosphere } = {}) {
  const { trainSamples: samples, trainStart, dt, extinctionSite } = meteor;
  if (samples.length < 3) return null;
  const { line: lines } = spectraAt(extinctionSite);
  const profile = samplePersistence(meteor, random);
  const transport = trainAtmosphere(meteor.observerRadius, atmosphere);
  const line = lineGeometry(samples[0].position, samples.at(-1).position);
  const track = [];
  // Preserve the onset and immediate neighbours of every failure even on very long grazers.
  const last = samples.length - 1;
  const uniformSpans = Math.min(last, maxTrainPoints - 1 - 3 * maximumBreakups);
  let next = 0;

  // Close the preceding cell when the next knot is known. Midpoints
  // can fall between solver samples, so retain fractional boundaries.
  let previous = -1, first;
  function finishCell(end) {
    const segment = track[track.length - 1];
    if (profile.persistent) depositColumn(segment, samples, dt, first, end);
    transport(segment, samples[previous]);
    first = end;
  }

  function addSegment(index) {
    const sample = samples[index];
    const [x, y, z] = sample.position;
    const range = Math.sqrt(x*x + y*y + z*z);
    if (z / range < meteor.horizonZ) return;
    const transmission = lineTransmission(z / range, lines);
    const depositedAt = trainStart + index * dt;
    const segment = sampleAfterglow(meteor, sample, apertureFactor(line, range), transmission);
    segment.position = sample.position;
    segment.depositedAt = depositedAt;
    if (previous >= 0) finishCell((index + previous) / 2);
    else first = index - 0.5;
    previous = index;
    segment.vapor = 0;
    segment.ionYield = 0;
    segment.initialSpread = trainEmission.initialSigma;
    track.push(segment);
  }
  for (let i = 0; i <= last; i++) {
    // A whole-number stride can discard half the resolution when
    // the flight exceeds the sampling budget by just one point.
    const uniform = i === Math.round(next * last / uniformSpans);
    if (uniform) next++;
    if (uniform || samples[i].breakup
        || samples[i - 1]?.breakup || samples[i + 1]?.breakup) addSegment(i);
  }
  if (track.length < 3) return null;
  finishCell(previous + 0.5);
  return trainLifetime(track, profile);
}
