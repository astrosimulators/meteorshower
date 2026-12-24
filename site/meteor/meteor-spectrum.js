// SPDX-License-Identifier: AGPL-3.0-only
// Head spectrum and the sodium release shared with train-source.js.
// See docs/physics-audit.md for measurements and limits.
import { clamp, mix, smoothstep } from '../math.js';
import { flightStep } from './meteor-environment.js';
import { vacuumHead, spectralRow, spectralStride as stride, spectralOffset as offset, intervals } from './spectral-transport.js';

// The catalog measures line ratios. The bright-fireball survey measures
// band/total, including infrared. Only the speed and size trend of Mg
// is used from that survey. Do not equate its denominator to visual flux.
function bandModel(magnitude) {
  const bright = smoothstep(9, 11, -magnitude);
  const extreme = smoothstep(11, 13, -magnitude);
  return {
    mg25: -1.21 - 0.02 * bright + 0.04 * extreme,
    slope: mix(mix(0.0202, 0.0145, bright), 0.0079, extreme),
  };
}

// Normal spectra in VizieR J/A+A/580/A67. Fit log ratios with a
// common smooth transition and hold the low-speed end bounded.
function lineRatio(plateau, excess) {
  const logIncrease = Math.LN10 * excess;
  const low = plateau * Math.exp(logIncrease);
  return cool => cool === 0 ? plateau : cool === 1 ? low : plateau * Math.exp(logIncrease * cool);
}

const sodiumRatio = lineRatio(0.61, 0.438);
const ironRatio = lineRatio(0.57, 0.169);

export function bandStrengths(speed, model) {
  const delta = clamp(speed, 11, 72) - 25;
  const logMg = model.mg25 - Math.abs(delta) * (delta < 0 ? 0.024 : model.slope);
  const cool = 1 - smoothstep(22, 34, speed);
  return { magnesium: Math.exp(Math.LN10 * logMg), naMg: sodiumRatio(cool), feMg: ironRatio(cool) };
}

// Use independent bits of the same body draw for composition and
// excitation. No new draws in the sequence used for fragmentation or wind.
export function sampleSpectrum(stream, material, mass, absoluteMagnitude, random) {
  const sodiumDraw = random();
  const draw = random();
  const bits = Math.min(0xffffffff, Math.floor(draw * 0x100000000));
  const magnesium = 0.78 + 0.44 * (bits >>> 24) / 255;
  const iron = 2 ** (((bits >>> 16 & 255) / 255 - 0.5) * 1.6);
  const excitation = (bits >>> 8 & 255) / 255;
  const hydrogen = ((bits & 15) / 15) ** 4;
  const airYield = 2 ** (((bits >>> 4 & 15) / 15 - 0.5) * 1.5);
  const diameterMm = 1000 * Math.cbrt(6 * mass / (Math.PI * material.density));
  const small = 1 - smoothstep(3, 23, diameterMm);
  let sodium = 0.75 + 0.55 * sodiumDraw;
  let earlyRelease = 0;
  switch (stream) {
    case 'geminids':
      // Abe et al. (2020) and Henych et al. (2024). Strong depletion
      // can occur in small grains. Large Geminids retain near-normal Na.
      sodium = mix(0.84 + 0.32 * sodiumDraw, 0.03 + sodiumDraw ** 2, small);
      break;
    case 'quadrantids':
      sodium *= 1 - 0.32 * small;
      earlyRelease = 0.50;
      break;
    case 'leonids':
      // Early release is clearest in faint and medium Leonids.
      earlyRelease = 0.35 + 2.2 * small;
      break;
    case 'draconids':
      // Fine grains expose volatiles early. More compact aggregates
      // can retain sodium until a later disruption.
      earlyRelease = 2.2 * smoothstep(7, 22, material.grains[0].area);
      break;
  }
  return { sodium, magnesium, iron, excitation, hydrogen, airYield, earlyRelease, mass, bands: bandModel(absoluteMagnitude) };
}

// If f of the original mass remains, f^(1+k) of the sodium remains.
// Integrate that inventory over this step, including abrupt failures.
// The derivative is stable when the mass difference is negligible.
export function sodiumRelease({ mass, depositedMass }, spectrum) {
  const k = spectrum.earlyRelease;
  if (!k) return 1;
  const f = clamp(mass / spectrum.mass);
  const loss = clamp(depositedMass / spectrum.mass, 0, f);
  if (loss < 1e-6) return (1 + k) * (f - 0.5 * loss) ** k;
  return (f ** (1 + k) - (f - loss) ** (1 + k)) / loss;
}

// Retain signed RGB until all the emitters have been combined.
function band(table, i, fraction) {
  return fraction ? mix(table[i], table[i + stride], fraction) : table[i];
}

function encode(rgb) {
  const peak = Math.max(rgb[0], rgb[1], rgb[2]);
  const lift = Math.max(0, -Math.min(rgb[0], rgb[1], rgb[2]));
  const scale = 1 / (peak + lift);
  for (let i = 0; i < 3; i++) rgb[i] = Math.sqrt((rgb[i] + lift) * scale);
}

// Reduced spectrum. The transfer from mechanical power
// to individual emitters is an estimate. The solver independently sets V.
// Cooling gas keeps the neutral mixture and loses prompt air and ions.
export function sourceTerms(sample, spectrum, dt = flightStep) {
  const { speed, altitude, dragFraction, depositedMass } = sample;
  const bands = bandStrengths(speed, spectrum.bands);
  const fast = smoothstep(28, 63, speed);
  const hot = smoothstep(17, 57, speed);
  const high = smoothstep(75, 118, altitude);
  // Local ablated line mass in mg/m. Use a broad transition from isolated
  // grains to dense vapor, including erosion before any pressure failures.
  const lineMass = 1000 * depositedMass / (dt * Math.max(speed, 0.001));
  const dense = lineMass / (lineMass + 0.20);
  const vapor = 1 - dragFraction;
  // Scale drag relative to a reference ablation coefficient of 0.022 s²/km².
  // Both terms go to zero with their respective energy channels.
  const excitation = spectrum.excitation;
  const impact = Math.sqrt(dragFraction * (1 + 0.011 * speed * speed));
  const air = fast * impact * spectrum.airYield * (0.087 + 0.090 * high) * (1 - 0.30 * dense);
  const continuum = (0.26 + 0.47 * hot) * (0.85 + 0.30 * excitation);
  // Only a fraction of the wide-band trend transfers to visible contrast.
  const contrast = (0.55 + 1.43 * hot + dense * (0.4 + 0.6 * hot)) * (1.4 - 0.8 * excitation);
  const strength = vapor * Math.sqrt(bands.magnesium) * contrast;
  const mg = strength * spectrum.magnesium;
  const na = strength * spectrum.sodium * sodiumRelease(sample, spectrum) * bands.naMg;
  const fe = strength * spectrum.iron * bands.feMg;
  const blueIron = fe * (0.28 + (0.70 + 0.55 * dense) * excitation);
  // Ionized metal lines require a hot, well-developed column. The
  // atmospheric bands can already be visible during the faint onset.
  const ions = vapor * hot * dense * (0.03 + 0.98 * excitation);
  const hydrogen = fast * strength * spectrum.hydrogen;

  return { continuum, mg, na, fe, blueIron, ions, air, hydrogen };
}

// Both emission stages come from the same slice of ablation history.
// The atlas needs only their two packed chromaticities.
// Both light paths use the same emitters. Only the direct beam
// needs altitude interpolation and a separate cooling spectrum.
function mixHead(terms, head, wake, table, lower, fraction) {
  const { continuum, mg, na, fe, blueIron, ions, air, hydrogen } = terms;
  for (let i = 0; i < 3; i++) {
    const a = lower * stride + i;
    const warm = band(table, a + offset.warm, fraction);
    const hot = band(table, a + offset.hot, fraction);
    const neutral = na * band(table, a + offset.sodium, fraction) + fe * band(table, a + offset.iron, fraction);
    head[i] = mix(warm, hot, continuum) + neutral
      + mg * band(table, a + offset.magnesium, fraction)
      + blueIron * band(table, a + offset.blueIron, fraction)
      + ions * band(table, a + offset.ions, fraction)
      + air * band(table, a + offset.air, fraction)
      + hydrogen * band(table, a + offset.hydrogen, fraction);
    if (wake) wake[i] = warm + neutral + mg * band(table, a + offset.wake, fraction);
  }
}

export function meteorColor(sample, spectrum, head, wake, table, height, dt = flightStep, emission) {
  const terms = sourceTerms(sample, spectrum, dt);
  const row = spectralRow(height);
  const lower = Math.min(Math.floor(row), intervals - 1);
  mixHead(terms, head, wake, table, lower, row - lower);
  if (emission) mixHead(terms, emission, null, vacuumHead, 0, 0);
  encode(head);
  encode(wake);
  return head;
}
