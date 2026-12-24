// SPDX-License-Identifier: AGPL-3.0-only
import { apparentHeight } from './refraction.js';
import { clamp } from '../math.js';
import { incidenceAngle, integratedIncidence, meteorFieldRing, meteorLayerHeight } from '../meteor/meteor-sampling.js';

const azimuthSamples = 768;
const radialSamples = 64;
const goldenFraction = (Math.sqrt(5) - 1) / 2;

// A stereographic screen edge is a plane on the unit sphere:
// view.z ± 2 * lens * view[axis] <= 1. Express the four normals in
// horizontal coordinates with azimuth measured from the radiant.
function screenEdges({ rotation, x, y }, radiantAzimuth) {
  const edges = [];
  for (const axis of [0, 1]) {
    const scale = 2 * (axis === 0 ? x : y);
    for (const side of [-scale, scale]) {
      const north = rotation[2] + side * rotation[axis];
      const east = rotation[5] + side * rotation[axis + 3];
      const up = rotation[8] + side * rotation[axis + 6];
      const center = Math.atan2(east, north) - radiantAzimuth;
      edges.push({ horizontal: Math.hypot(north, east), up,
        center: Math.atan2(Math.sin(center), Math.cos(center)) });
    }
  }
  return edges;
}

// Restrict the radial quadrature to the cone through the camera corners.
// This lets even a highly magnified view resolve part of a single annulus.
function radialBounds(field, { rotation, x, y, refraction }) {
  const altitude = Math.atan2(-rotation[8], Math.hypot(rotation[2], rotation[5]));
  const corner = 2 * Math.atan(Math.hypot(0.5 / x, 0.5 / y));
  const [start, width] = field.annuli.at(-1);
  const horizon = Math.sqrt(start + width);
  function radiusAt(angle) {
    if (angle <= Math.asin(field.horizonZ)) return horizon;
    if (angle >= Math.PI / 2) return 0;
    const slope = Math.tan(angle);
    let low = 0;
    let high = horizon;
    for (let i = 0; i < 32; i++) {
      const radius = (low + high) / 2;
      const height = meteorLayerHeight(field.elevation, radius, field.layer);
      if (apparentHeight(radius, height, refraction) > slope * radius) low = radius;
      else high = radius;
    }
    return (low + high) / 2;
  }
  return [radiusAt(altitude + corner), radiusAt(altitude - corner)];
}

// A plane cuts a ring in at most two places. Sort their azimuths and test
// each interval once, including disconnected slices of the same ring.
function ringCuts(edges, radius, height, range, arc, cuts) {
  cuts.length = 0;
  cuts.push(-arc, arc);
  for (const edge of edges) {
    const bound = range - edge.up * height;
    const span = edge.horizontal * radius;
    if (bound >= span) continue;
    if (bound <= -span) return false;
    const angle = Math.acos(bound / span);
    let left = edge.center - angle;
    let right = edge.center + angle;
    if (left < -Math.PI) left += 2 * Math.PI;
    if (right > Math.PI) right -= 2 * Math.PI;
    if (Math.abs(left) < arc) cuts.push(left);
    if (Math.abs(right) < arc) cuts.push(right);
  }
  cuts.sort((a, b) => a - b);
  return true;
}

// Integrate incidence exactly over each visible arc, sampling only the
// remaining variation of the display response across the sky. Stagger
// adjacent rings to avoid repeatedly sampling the same longitudes.
function ringContribution(field, view, radius, mass, phase) {
  const { refraction, edges, cuts, radiantAzimuth, weight } = view;
  const height = meteorLayerHeight(field.elevation, radius, field.layer);
  const apparent = apparentHeight(radius, height, refraction);
  const range = Math.hypot(radius, apparent);
  const { arc, across } = meteorFieldRing(field, radius);
  if (!arc || !ringCuts(edges, radius, apparent, range, arc, cuts)) return 0;
  const total = 2 * integratedIncidence(arc, field.up, across);
  if (total <= 0) return 0;
  let visible = 0;
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1], b = cuts[i];
    const middle = (a + b) / 2;
    if (edges.some(edge => edge.horizontal * radius * Math.cos(middle - edge.center)
      + edge.up * apparent > range)) continue;
    const offset = integratedIncidence(a, field.up, across);
    const extent = integratedIncidence(b, field.up, across) - offset;
    const probability = mass * clamp(extent / total);
    const samples = Math.ceil(azimuthSamples * probability);
    for (let j = 0; j < samples; j++) {
      const target = offset + extent * (j + phase) / samples;
      const angle = radiantAzimuth + incidenceAngle(target, field.up, across, a, b);
      if (view.blocked && view.blocked(angle, apparent / range)) continue;
      visible += probability / samples * weight(radius * Math.cos(angle), radius * Math.sin(angle), height);
    }
  }
  return visible;
}

// Average the display response at geometric topocentric points (km).
// As in meteorFieldTarget the CDF includes range, extinction and incidence,
// and squared radius is uniform within each annulus.
export function visibleFieldFraction(field, radiantAzimuth, camera, weight) {
  if (!(field.effectiveArea > 0)) return 0;
  const [inner, outer] = radialBounds(field, camera);
  if (outer <= inner) return 0;
  const view = { refraction: camera.refraction, edges: screenEdges(camera, radiantAzimuth),
    cuts: [], radiantAzimuth, weight, blocked: camera.blocked };
  const step = (outer - inner) / radialSamples;
  let ring = 0;
  let visible = 0;
  for (let bin = 0; bin < field.annuli.length; bin++) {
    const [start, width] = field.annuli[bin];
    const from = Math.max(inner, Math.sqrt(start));
    const to = Math.min(outer, Math.sqrt(start + width));
    if (to <= from) continue;
    const area = field.cumulative[bin] - (field.cumulative[bin - 1] ?? 0);
    const parts = Math.ceil((to - from) / step);
    const delta = (to ** 2 - from ** 2) / parts;
    const mass = area / field.effectiveArea * delta / width;
    for (let part = 0; part < parts; part++) {
      const radius = Math.sqrt(from ** 2 + (part + 0.5) * delta);
      ring++;
      visible += ringContribution(field, view, radius, mass, ring * goldenFraction % 1);
    }
  }
  return clamp(visible);
}
