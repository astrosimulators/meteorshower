// SPDX-License-Identifier: AGPL-3.0-only
// Sampling a visual population in a finite atmospheric shell. Both the
// all-sky arrival clock and the in-view estimate use these distributions.
import { clamp, radians } from '../math.js';
import { opticalPath, visualLoss, extinctionAt } from '../sky/extinction.js';
import { earthRadius } from './meteor-environment.js';

export const luminousLayerAltitude = 97;

export function exponentialInterval(random = Math.random) {
  return -Math.log1p(-clamp(random(), 1e-9, 1 - 1e-9));
}

// A Poisson arrival clock in units of expected events. A burst may fill
// several arrival slots within a single frame. The budget bounds catch-up.
export function advanceArrivals(next, perSecond, elapsed, budget, random = Math.random) {
  if (perSecond <= 0 || elapsed <= 0) return { offsets: [], limited: false, next };
  const boundary = perSecond * elapsed;
  const offsets = [];
  while (next <= boundary && offsets.length < budget) {
    offsets.push(next / perSecond);
    next += exponentialInterval(random);
  }
  const limited = next <= boundary;
  return { offsets, limited, next: limited ? exponentialInterval(random) : next - boundary };
}

const countField = { altitude: 50 * radians, radius: 52.5 * radians };
const fieldBins = 256;

export function meteorLayerHeight(elevation, radius, layer) {
  return Math.sqrt((earthRadius + layer) ** 2 - radius ** 2) - earthRadius - elevation;
}

function visibleArcFraction(altitude) {
  const threshold = (Math.cos(countField.radius) - Math.sin(altitude) * Math.sin(countField.altitude))
    / (Math.cos(altitude) * Math.cos(countField.altitude));
  return Math.acos(clamp(threshold, -1, 1)) / Math.PI;
}

function distributionIndex(cumulative, value) {
  let first = 0;
  let last = cumulative.length - 1;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (cumulative[middle] < value) first = middle + 1;
    else last = middle;
  }
  return first;
}

function incomingArc(up, across) {
  if (across <= Math.abs(up)) return up > 0 ? Math.PI : 0;
  return Math.acos(-up / across);
}

export const integratedIncidence = (angle, up, across) => up * angle + across * Math.sin(angle);

// Invert the conditional azimuth distribution on an incoming arc.
export function incidenceAngle(target, up, across, low, high) {
  for (let iteration = 0; iteration < 20; iteration += 1) {
    const middle = (low + high) / 2;
    if (integratedIncidence(middle, up, across) < target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

// Integrate the incident stream over the visible atmospheric shell. For a
// ring in the horizontal plane the shell area Jacobian is 1 / cos(tilt),
// so the local inward projection becomes max(0, up + across * cos(azimuth)).
// Keep the zenith reference cone weighted by range and extinction (IMO 7.68).
export function buildMeteorField(elevation, population, radiantAltitude = Math.PI / 2,
  layer = luminousLayerAltitude, horizonZ = 0) {
  const shell = earthRadius + layer;
  // Intersect the limiting geometric ray with the luminous shell. The
  // projected, refracted limb is the same boundary in display coordinates.
  const observer = earthRadius + elevation;
  const atLevel = Math.sqrt(shell ** 2 - observer ** 2);
  const along = observer * horizonZ;
  const horizon = (Math.hypot(atLevel, along) - along) * Math.sqrt(1 - horizonZ ** 2);
  const up = Math.sin(radiantAltitude);
  const horizontal = Math.cos(radiantAltitude);
  const geometry = { up, horizontal, shell };
  const nearestIncoming = Math.max(0, -shell * up);
  const extinctionSite = extinctionAt(elevation);
  const annuli = [];
  const cumulative = [];
  let total = 0;
  let referenceArea = 0;
  // Keep the calibration quadrature fixed above level and extend it
  // through the visible lower strip with the same radial resolution.
  const bins = Math.ceil(fieldBins * horizon / atLevel);
  for (let bin = 0; bin < bins; bin += 1) {
    const inner = atLevel * bin / fieldBins;
    const outer = Math.min(horizon, atLevel * (bin + 1) / fieldBins);
    const visibleRing = reducedRing(inner, outer, elevation, layer, population, extinctionSite);
    referenceArea += visibleRing.area * visibleArcFraction(visibleRing.altitude);
    const start = Math.max(inner, nearestIncoming);
    if (start >= outer) continue;
    const ring = start === inner ? visibleRing : reducedRing(start, outer, elevation, layer, population, extinctionSite);
    const { across, arc } = meteorFieldRing(geometry, ring.radius);
    if (arc === 0) continue;
    total += ring.area * integratedIncidence(arc, up, across) / Math.PI;
    annuli.push([start ** 2, outer ** 2 - start ** 2]);
    cumulative.push(total);
  }
  return { elevation, horizonZ, population, radiantAltitude, layer, ...geometry, annuli,
    cumulative, effectiveArea: total, referenceArea };
}

function reducedRing(inner, outer, elevation, layer, population, extinctionSite) {
  const radius = Math.sqrt((inner ** 2 + outer ** 2) / 2);
  const height = meteorLayerHeight(elevation, radius, layer);
  const range = Math.hypot(radius, height);
  const sinAltitude = height / range;
  // The same full-column loss weights the collecting area and its ZHR
  // reference. Sampled peak magnitudes are already apparent at the observer.
  const loss = 5 * Math.log10(range / 100) + visualLoss(opticalPath(sinAltitude, extinctionSite));
  return { radius, altitude: Math.asin(sinAltitude), area: Math.PI * (outer ** 2 - inner ** 2) * population ** -loss };
}

// The view integral and random flights use the same conditional distribution
// around a ring. Angles are measured relative to the radiant's azimuth.
export function meteorFieldRing(field, radius) {
  const across = field.horizontal * radius / Math.sqrt(field.shell ** 2 - radius ** 2);
  return { across, arc: incomingArc(field.up, across) };
}

export function meteorFieldTarget(field, percentile, azimuth, radiantAzimuth = 0) {
  const value = percentile * field.effectiveArea;
  const bin = distributionIndex(field.cumulative, value);
  const previous = bin > 0 ? field.cumulative[bin - 1] : 0;
  const offset = (value - previous) / (field.cumulative[bin] - previous);
  const [start, width] = field.annuli[bin];
  const radius = Math.sqrt(start + offset * width);
  const { across, arc } = meteorFieldRing(field, radius);
  const side = 2 * azimuth - 1;
  let angle = side * arc;
  if (arc > 0 && across > 1e-8) {
    const target = Math.abs(side) * integratedIncidence(arc, field.up, across);
    angle = Math.sign(side) * incidenceAngle(target, field.up, across, 0, arc);
  }
  return [radius * Math.cos(radiantAzimuth + angle), radius * Math.sin(radiantAzimuth + angle),
    meteorLayerHeight(field.elevation, radius, field.layer)];
}

// Published fit to the IMO visual perception function, averaged over the
// standard visual field. The fitted range includes rare meteors just fainter
// than the stellar limiting magnitude (a negative magnitude difference).
function meteorPerception(gap) {
  if (gap >= 7.6) return 1;
  const numerator = -2.6114012 + gap * (1.4267014 + gap * (-0.2717859 + 0.017006668 * gap));
  const denominator = 1 + gap * (0.026855133 + gap * (-0.15984339 + 0.031934995 * gap));
  return clamp(10 ** (numerator / denominator), 0, 1);
}

export function buildCountedMagnitudes(limit, population, brightest) {
  const minGap = -0.4;
  const gapRange = Math.max(0, limit - brightest - minGap);
  const bins = Math.ceil(gapRange / 0.025);
  const step = bins > 0 ? gapRange / bins : 0;
  const cumulative = [];
  let total = 0;
  for (let index = 0; index < bins; index += 1) {
    const gap = minGap + (index + 0.5) * step;
    total += population ** -gap * meteorPerception(gap);
    cumulative.push(total);
  }
  return { limit, population, brightest, minGap, step, cumulative, total };
}

export function countedFraction(distribution, reference) {
  // Restore the limiting-magnitude normalization before comparing the integrals.
  const area = distribution.total * distribution.step;
  const referenceArea = reference.total * reference.step;
  return referenceArea > 0
    ? area / referenceArea * distribution.population ** (distribution.limit - reference.limit)
    : 0;
}

// The CDF is ordered faint to bright and linear inside each 0.025 mag bin.
// Both the solver and the display integral use this same probability mass.
export function fainterMass({ limit, minGap, step, cumulative, total }, magnitude) {
  if (!total) return 0;
  const end = (limit - minGap - magnitude) / step;
  if (end <= 0) return 0;
  if (end >= cumulative.length) return total;
  const bin = Math.floor(end);
  const previous = bin > 0 ? cumulative[bin - 1] : 0;
  return previous + (end - bin) * (cumulative[bin] - previous);
}

export function countedMagnitude(distribution, random = Math.random, brightest = distribution.brightest) {
  const { limit, minGap, step, cumulative, total } = distribution;
  const available = brightest > distribution.brightest ? fainterMass(distribution, brightest) : total;
  if (!available) return null;
  const value = random() * available;
  const bin = distributionIndex(cumulative, value);
  const previous = bin > 0 ? cumulative[bin - 1] : 0;
  const offset = (value - previous) / (cumulative[bin] - previous);
  return limit - (minGap + (bin + offset) * step);
}

export function observedRate(zhr, field, detectableFraction = 1) {
  return zhr * field.effectiveArea / field.referenceArea * detectableFraction;
}
