// SPDX-License-Identifier: AGPL-3.0-only
// Integrate once at each site. Sample more densely near the horizon where
// optical path lengths change rapidly. No per-frame spectral integration.
import { clamp, mix } from '../math.js';
import { opticalPath, transmission, visualLoss } from '../sky/extinction.js';
import { headWeights, lineWeights, columnWeights, coefficients } from './spectral-basis.js';

// Keep the original positive-altitude sampling exactly. Extend below
// true horizontal to cover the lowest visible ray at 9 km.
export const upper = 128, lower = 64, depression = .055;
export const intervals = upper + lower;
export const bend = 0.1;
export const spectralRow = height => {
  const s = clamp(height);
  return lower + (height < 0 ? lower * Math.max(-1, height / depression)
    : upper * (1 + bend) * s / (s + bend));
};

const heads = Object.values(headWeights);
const lines = [lineWeights.oxygen, lineWeights.magnesium, lineWeights.low, lineWeights.dust];
const columns = Object.values(columnWeights);
export const spectralStride = heads.length * 3;
export const spectralOffset = Object.fromEntries(Object.keys(headWeights).map((name, i) => [name, 3*i]));
export const columnNames = Object.keys(columnWeights);
const tables = new WeakMap();

function integrate(weights, beam, values, at, size) {
  for (let i = 0; i < weights.length; i += size + 1) {
    const light = beam[weights[i]];
    for (let j = 0; j < size; ++j) values[at+j] += light * weights[i+1+j];
  }
}

// The same signed emitter weights, before either atmospheric path.
export const vacuumHead = new Float64Array(spectralStride);
const unitBeam = new Float64Array(coefficients.length).fill(1);
heads.forEach((weights, i) => integrate(weights, unitBeam, vacuumHead, i * 3, 3));

export function spectraAt(site) {
  if (tables.has(site)) return tables.get(site);
  const width = intervals + 1;
  const head = new Float64Array(width * spectralStride);
  const line = new Float64Array(width * lines.length);
  const column = new Float32Array(width * columns.length * 4);
  const beam = new Float64Array(coefficients.length);
  for (let i = 0; i < width; i++) {
    const row = i - lower;
    const height = row < 0 ? depression * row / lower : bend * row / (upper * (1 + bend) - row);
    const path = opticalPath(height, site);
    for (let j = 0; j < beam.length; j++) beam[j] = transmission(path, coefficients[j]);
    // Amplitudes of the prompt lines are attenuated here in the worker.
    // The shader uses only their normalized hue. Persistent columns drift
    // before they emit, so apply their full beam at the current direction.
    for (let j = 0; j < lines.length; j++) integrate(lines[j], beam, line, i*lines.length + j, 1);
    for (let j = 0; j < columns.length; j++) integrate(columns[j], beam, column, (j*width + i)*4, 3);
    // Flight flux already includes visual extinction in the solver.
    const inv = 10 ** (0.4 * visualLoss(path));
    for (let j = 0; j < beam.length; j++) beam[j] *= inv;
    for (let j = 0; j < heads.length; j++) integrate(heads[j], beam, head, i*spectralStride + j*3, 3);
  }
  const result = { head, line, column };
  tables.set(site, result);
  return result;
}

export function lineTransmission(height, table) {
  const row = spectralRow(height);
  const lower = Math.min(Math.floor(row), intervals - 1);
  const at = lower * lines.length;
  const value = i => mix(table[at+i], table[at+i+lines.length], row - lower);
  return { oxygen: value(0), magnesium: value(1), low: value(2), dust: value(3) };
}
