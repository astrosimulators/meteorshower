// SPDX-License-Identifier: AGPL-3.0-only
// Formation and persistence use the complete deposition record before it
// is reduced to render knots. Positions in km, masses in kg, speeds in km/s.
import { mix, smoothstep } from '../math.js';
import { ionization } from './train-source.js';
import { maxEntrySpeed } from './meteor-environment.js';
import { trainEmission as emission } from './train-emission.js';

// Formation describes penetration into the layer. For light along a
// formed train, the observed altitude intervals have a wider upper tail.
// See tools/fit-train-layer.py for the interval-weighted half profiles.
const layerCentre = 89.4;
const depositionWeight = (height, width) => Math.exp(-0.5 * ((height - layerCentre) / width) ** 2);

// Ordered logistic fit to the 636 camera records, with lower limits for
// obscured trains. See tools/fit-train-duration.py for the fitted thresholds.
const edges = [60, 120, 300, 600, 900];
const edgeOdds = [-2.28151, -0.89050, 0.44347, 1.74502, 2.83031].map(x => Math.exp(-x));
// Extend the last observed log-odds slope, conditioning the open bin
// on a one-hour upper bound. Avoid giving every long train a flat tail.
const tailExponent = Math.log(edgeOdds.at(-2) / edgeOdds.at(-1)) / Math.log(edges.at(-1) / edges.at(-2));
const tailLimit = (edges.at(-1) / 3600) ** tailExponent;
const referenceMass = 0.0004;
const tailMass = 0.004;

// Sample an opportunity for late light, not the last visible frame.
// Above the well-populated mass range halve the asymptotic log slope.
// This regularizes extrapolation without clipping high-mass events together.
export function durationQuantile(mass, quantile) {
  const relative = mass / referenceMass * Math.sqrt((tailMass + referenceMass) / (tailMass + mass));
  const odds = relative ** 0.43431;
  let lower = 22, previous = 0;
  for (let i = 0; i < edges.length; i++) {
    const cdf = 1 / (1 + odds * edgeOdds[i]);
    if (quantile < cdf) {
      const fraction = (quantile - previous) / (cdf - previous);
      return lower * (edges[i] / lower) ** fraction;
    }
    previous = cdf;
    lower = edges[i];
  }
  const tailOdds = odds * edgeOdds.at(-1);
  const upper = 1 / (1 + tailOdds * tailLimit);
  const rank = mix(previous, upper, (quantile - previous) / (1 - previous));
  return lower * (tailOdds * rank / (1 - rank)) ** (1 / tailExponent);
}

export function samplePersistence(meteor, random) {
  const { trainSamples: samples, photometricMass } = meteor;
  const brightness = -meteor.absoluteMagnitude;
  let depositedMass = 0;
  let penetrated = false;
  for (const sample of samples) {
    const deposited = sample.depositedMass * depositionWeight(sample.depositionAltitude, 3.8);
    depositedMass += deposited;
    if (sample.depositionAltitude <= 93.5 && deposited > 0) penetrated = true;
  }
  // Preserve the formation draw independently of the conditional
  // lifetime fit. No line of sight or display threshold enters either.
  const layerMaterial = -Math.expm1(-depositedMass / 0.00020);
  const persistentChance = (0.025 + 0.93 * smoothstep(-1.5, 10, brightness)) * layerMaterial;
  const persistent = meteor.absoluteMagnitude <= 5 && penetrated && random() < persistentChance;
  const duration = persistent ? durationQuantile(photometricMass, random()) : emission.promptEnd;
  return { persistent, duration };
}

// Integrate every solver step in the knot's cell, including narrow peaks
// between knots. Half of a step on a shared boundary belongs to each cell.
// Neutral vapor feeds the continuum. The plasma phase draws on a smaller
// inventory weighted by the ionization yield, relative to the fastest entry.
const peakYield = ionization(maxEntrySpeed);
export function depositColumn(segment, samples, dt, first, last) {
  let mass = 0, kinetic = 0, length = 0, charged = 0;
  for (let i = Math.round(first); i <= Math.floor(last); i++) {
    const { speed, depositedMass, depositionAltitude } = samples[i];
    const weight = i === first || i === last ? 0.5 : 1;
    const width = depositionAltitude < layerCentre ? 3.72 : 4.49;
    const vapor = weight * depositedMass * depositionWeight(depositionAltitude, width);
    mass += vapor;
    charged += vapor * ionization(speed);
    kinetic += weight * depositedMass * speed * speed;
    length += weight * speed;
  }
  const km = length * dt;
  segment.vapor = mass * 1000 / km; // kg/km to mg/m
  segment.ionYield = mass > 0 ? Math.min(1, charged / (mass * peakYield)) : 0;
  // Ablated kinetic energy per metre controls initial expansion independently
  // of the ambient mixing field. 45 kJ/m is a scale, not a threshold.
  const joulesPerMetre = 500 * kinetic / km;
  const expansion = Math.sqrt(joulesPerMetre / (joulesPerMetre + 45000));
  segment.initialSpread = mix(emission.initialSigma, emission.expandedSigma, expansion);
}
