// SPDX-License-Identifier: AGPL-3.0-only
// Direct paths only. Match engine/src/algos/extinction.h. Geometry uses
// true altitude before the separate rotation applied by the renderer.
import { columns } from './grazing-data.js';
import { clamp } from '../math.js';
import { profile as p, red, blue } from './extinction-data.js';

export const vacuum = Object.freeze([0, 0, 0, 1]);
let lastKm, lastSite;

// Mirror the native fit. Bound queries outside the visible domain
// (e.g. culled stars and the end of the meteor spectrum texture).
function grazing(path, height, curvature) {
  const y = clamp(((6371 + p.ozoneHeight) * Math.sqrt(1 - curvature) - 6371) / 9);
  const x = Math.min(-height / .055, .22 + .85 * Math.sqrt(y));
  for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let i = columns.length - 4; i >= 0; i -= 4) {
      const row = columns[i][c] + y * (columns[i+1][c] + y * (columns[i+2][c] + y * columns[i+3][c]));
      sum = row + x * sum;
    }
    path[c] *= Math.exp(x * sum);
  }
  return path;
}

function polynomial(rows, variable) {
  return rows.reduceRight((sum, row) => '(' + row + ' + ' + variable + ' * ' + sum + ')');
}

const terms = columns.map(row => 'vec3(' + row + ')');
const ratios = polynomial(terms.flatMap((_, i) =>
  i % 4 ? [] : [polynomial(terms.slice(i, i + 4), 'v')]), 'd');

// Three vertical losses at 550 nm plus the curvature of the ozone shell.
// The immutable result also keys the per-site meteor spectrum tables.
export function extinctionAt(km) {
  if (km === lastKm) return lastSite;
  const radius = (6371 + km) / (6371 + p.ozoneHeight);
  lastKm = km;
  lastSite = Object.freeze([p.gasMag * Math.exp(-km / p.gasHeight),
    p.aerosolMag * Math.exp(-km / p.aerosolHeight), p.ozoneMag, 1 - radius * radius]);
  return lastSite;
}

export function opticalPath(height, site) {
  const s = clamp(height);
  // Young (1994) uses the true zenith angle for the molecular column.
  const x = ((1.002432 * s + 0.148386) * s + 0.0096467)
    / (((s + 0.149864) * s + 0.0102963) * s + 0.000303978);
  // Apparent zenith cosine for the aerosol and thin ozone layers.
  const u = s + p.bend * (site[0] / p.gasMag) * (1 - s*s) / (s + p.bendTerm / (s + p.bendOffset));
  const a = u + p.aerosolBase * Math.exp(-p.aerosolRate * u);
  const path = [site[0] * x, site[1] / a, site[2] / Math.sqrt(u*u + site[3] * (1 - u*u))];
  return height < 0 && site[0] > 0 ? grazing(path, height, site[3]) : path;
}

export const visualLoss = path => path[0] + path[1] + path[2];
export const visualTransmission = (height, site) => 10 ** (-0.4 * visualLoss(opticalPath(height, site)));
export const transmission = (path, k) => Math.exp(-0.4 * Math.LN10 *
  (path[0] * k[0] + path[1] * k[1] + path[2] * k[2]));

// The Gaia layer uses the same effective 620/550/460 nm bands as the
// point and disk shaders. The middle component retains absolute V loss.
export const extinctionShader = `
uniform vec4 extinctionSite;
vec3 beamTransmission(float height) {
  float s = clamp(height, 0.0, 1.0);
  float x = ((1.002432*s + 0.148386)*s + 0.0096467)
          / (((s + 0.149864)*s + 0.0102963)*s + 0.000303978);
  float u = s + ${p.bend / p.gasMag} * extinctionSite.x * (1.0-s*s)
            / (s + ${p.bendTerm} / (s + ${p.bendOffset}));
  float a = u + ${p.aerosolBase} * exp(-${p.aerosolRate} * u);
  vec3 path = extinctionSite.xyz * vec3(x, 1.0/a, inversesqrt(u*u + extinctionSite.w*(1.0-u*u)));
  if (height < 0.0 && extinctionSite.x > 0.0) {
    float v = clamp((${6371 + p.ozoneHeight}.0 * sqrt(1.0 - extinctionSite.w) - 6371.0) / 9.0, 0.0, 1.0);
    float d = min(-height / .055, .22 + .85 * sqrt(v));
    path *= exp(d * ${ratios});
  }
  vec3 loss = vec3(dot(path, vec3(${red})), dot(path,vec3(1.0)), dot(path, vec3(${blue})));
  return exp(${-0.4 * Math.LN10} * loss);
}`;
