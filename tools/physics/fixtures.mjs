// SPDX-License-Identifier: AGPL-3.0-only
import { extinctionAt, visualTransmission } from '../../site/sky/extinction.js';
import { direction, radians } from '../../site/math.js';
import { flightStep } from '../../site/meteor/meteor-environment.js';
import { sampleMaterial } from '../../site/meteor/meteor-material.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { createFlightHead, sampleFlight } from '../../site/meteor/flight-exposure.js';
import { sampleSpectrum } from '../../site/meteor/meteor-spectrum.js';
import { createMeteorTrain } from '../../site/meteor/meteor-train.js';
import { oxygenLight } from '../train-optics-reference.mjs';
import { packFlight } from '../../site/meteor/meteor-packing.js';

export function packedFlight(meteor) {
  const sampleCount = meteor.samples.length;
  const { heads: samples, envelope } = packFlight(meteor);
  return { dt: meteor.dt, peak: meteor.peak, sampleCount, samples, envelope };
}

export const sampleHead = (meteor, age) => sampleFlight(packedFlight(meteor), age, createFlightHead());

export function pointAtAltitude(directionToPoint, altitude, elevation) {
  const earthRadius = 6371;
  const radius = earthRadius + elevation;
  const along = directionToPoint[2] * radius;
  const distance = Math.sqrt(along ** 2 + (earthRadius + altitude) ** 2 - radius ** 2) - along;
  return directionToPoint.map(component => component * distance);
}

export const radiant = direction(90 * radians, 50 * radians);
const lineOfSight = direction(120 * radians, 35 * radians);
export const elevation = 0.19;
export const point = pointAtAltitude(lineOfSight, 97, elevation);

export function seededRandom(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export const spectrum = sampleSpectrum('perseids', sampleMaterial('perseids', () => 0.5), 0.03, -10, () => 0.5);
export const example = simulateMeteor({ radiant, entry: 59, magnitude: -1.5, elevation, point,
  maximumMass: 3.4, random: seededRandom(210) });

export const transmissionAt = (degrees, k) => visualTransmission(Math.sin(degrees * radians), k);

export const siteExtinction = extinctionAt(elevation);

export const promptTrain = createMeteorTrain(example, { random: () => 0.20 });

export const highSegment = promptTrain.track.reduce((best, segment) =>
  oxygenLight(segment, 0.24) > oxygenLight(best, 0.24) ? segment : best);

export const superfireball = simulateMeteor({ stream: 'leonids', radiant, entry: 71, magnitude: -14.3, elevation, point,
  maximumMass: 7.3, random: seededRandom(210) });
const rareDraws = [0.50, 0.999];
export const train = createMeteorTrain(superfireball, { random: () => rareDraws.shift() ?? 0.53 });

export const maxima = values => values.flatMap((v, i) => v > values[i-1] && v > values[i+1] ? [i] : []);

export const source = { dt: flightStep, spectrum: { magnesium: 1, iron: 1, sodium: 1, earlyRelease: 0 } };

export const trail = {
  dt: 0.025, spectrum, peak: 1000, peakIndex: 40, extinctionSite: siteExtinction,
  samples: Array.from({ length: 41 }, (_, index) =>
    ({ position: [index, 50, 1], altitude: 100, speed: 71, dragFraction: 0.016, depositedMass: 1e-5, mass: 0.01, power: 1500000, flux: 1000 })),
};
