// SPDX-License-Identifier: AGPL-3.0-only
// Prompt atmospheric emission deposited along a flight. The moving wake
// and long-lived chemistry have independent time scales and selection.
import { clamp, mix, smoothstep } from '../math.js';
import { oxygenScale, metalScale, dustScale } from './train-photometry.js';
import { densityAt, trainFloor, zeroMagnitudeWatts } from './meteor-environment.js';
import { sodiumRelease } from './meteor-spectrum.js';
import { trainEmission } from './train-emission.js';

// Baggaley (1977), Table 1. Relative O(¹S) production per unit visual
// luminosity at 105 km, every 10 km/s. Extrapolate to zero at the
// ionization threshold and hold the last estimate above 70 km/s.
const oxygenYields = [0, 0.0024, 0.069, 0.371, 0.719, 0.910, 1];

function oxygenYield(speed) {
  const index = clamp(speed / 10 - 1, 0, oxygenYields.length - 1);
  const i = Math.min(Math.floor(index), oxygenYields.length - 2);
  return mix(oxygenYields[i], oxygenYields[i + 1], index - i);
}

// O⁺ + O₂ charge transfer sets the formation time in a dense plasma.
// Baggaley (1976), Table 1. Molecular oxygen in cm⁻³ at 80–120 km,
// log interpolation with continuation of the end scale heights.
const logO2 = [7.9e13, 3.2e13, 1.3e13, 5.2e12, 2e12, 7.9e11, 3.5e11, 1.6e11, 7.3e10].map(Math.log);
const chargeTransfer = 2.5e-11; // cm³/s
const neutralLossAt95Km = 2.95; // s⁻¹, Baggaley (1978), p. 60
const radiativeLoss = 1 / 0.74; // s⁻¹
const electronQuenching = 9e-16; // m³/s
const densityAt95Km = densityAt(95);

function chargeTransferTime(height) {
  const index = (height - 80) / 5;
  const i = clamp(Math.floor(index), 0, logO2.length - 2);
  return Math.exp(-mix(logO2[i], logO2[i + 1], index - i)) / chargeTransfer;
}

// Jones (1997), visual fit at 30–60 km/s, extrapolated above. At lower
// speeds match the shape of his primary-ionization estimate (eq. 43)
// continuously to that fit. The two absolute normalizations differ.
// Compute v^2.25 as v² times two square roots in the worker loop.
const visualIonization = speed => 4.91e-6 * speed * speed * Math.sqrt(Math.sqrt(speed));
const ionizationAt30 = visualIonization(30);

export function ionization(speed) {
  if (speed <= 10) return 0;
  if (speed >= 30) return visualIonization(speed);
  return ionizationAt30 * ((speed - 10) / 20) ** 2 * Math.exp(0.8 * Math.log(speed / 30));
}

// A cylindrical, quasineutral column with a Gaussian radial density.
// Estimate recombinations per metre in the initial cooling interval.
// The line density q obeys dq/dt = −α q² / (2π (r₀² + 4Dt)).
// Radius and diffusion are radar proxies. Neither sets the optical width.
// The effective rate and conversion to visible light are uncertain.
const atomMass = 24 * 1.66054e-27; // kg, representative Mg-like vapor
const recombinationRate = 4e-18; // m³/s, atomic radiative scale
const coolingInterval = 0.12; // s

export function vaporColumn({ speed, depositedMass, depositionAltitude }, dt) {
  if (!depositedMass || speed <= 10) return { meanDensity: 0, recombined: 0, depletion: 0 };
  const electrons = ionization(speed) * depositedMass / (atomMass * 1000 * speed * dt);
  // Jones & Campbell-Brown (2005), eqs. 6 and 17.
  const logRadius = Math.LN10 * 0.0186 * (depositionAltitude - 100) + 0.6 * Math.log(speed / 40);
  const radius = 0.96 * Math.exp(logRadius);
  const diffusion = Math.exp(Math.LN10 * (0.06 * depositionAltitude - 4.74));
  const expansion = 4 * diffusion / (radius * radius);
  const exposure = Math.log1p(expansion * coolingInterval) / (8 * Math.PI * diffusion);
  const meanDensity = electrons * exposure / coolingInterval;
  const loss = recombinationRate * electrons * exposure;

  // Recombination power scales with q² at fixed radius. Average the extra
  // logarithmic loss from charge depletion over one second after cooling.
  // The reference line curves already include dilution as the column widens.
  const factor = recombinationRate * electrons / (8 * Math.PI * diffusion);
  const start = trainEmission.delayedRise;
  const initial = factor * Math.log1p(expansion * start);
  const final = factor * Math.log1p(expansion * (start + 1));
  const depletion = 2 * Math.log1p((final - initial) / (1 + initial));
  return { meanDensity, recombined: electrons * loss / (1 + loss), depletion };
}

// Projection is common to all sources. Apply wavelength-specific
// transmission after production and before exposure or visibility tests.
export function sampleAfterglow({ dt, spectrum }, sample, projection, transmission) {
  const power = sample.power / zeroMagnitudeWatts;
  const height = sample.depositionAltitude;
  const relativeDensity = densityAt(height) / densityAt95Km;
  const { meanDensity, recombined, depletion } = vaporColumn(sample, dt);

  // Competing losses limit the green response throughout its rise
  // and decay, even for high input power. Keep the effective
  // neutral quench near 95 km and average electron collisions over
  // the expanding column's first cooling interval.
  const greenRise = chargeTransferTime(height);
  const greenDecayRate = radiativeLoss + neutralLossAt95Km * relativeDensity + electronQuenching * meanDensity;
  const greenStrength = projection * transmission.oxygen * oxygenScale * power * oxygenYield(sample.speed);

  // Borovička & Jenniskens (2000) found a thermal continuum at
  // 75–91 km. Use breakup area lost per km as a proxy for hot dust,
  // with a smooth transition into the observed layer. No red pedestal.
  const aboveFloor = smoothstep(trainFloor, trainFloor + 5, height);
  const dustAreaPerKm = sample.speed > 0 ? sample.dustAreaLoss / (dt * sample.speed) : 0;
  const redStrength = projection * transmission.dust * dustScale * dustAreaPerKm * aboveFloor * (1 - smoothstep(91, 96, height));

  // The column already accounts for local speed. Approximate the
  // fraction cooled within the prompt interval by a collision rate
  // proportional to density, with an empirical reference at 95 km.
  const cooled = -Math.expm1(-relativeDensity);
  const yieldRatio = recombined * cooled / 6e13;
  const metal = Math.log1p(yieldRatio) * metalScale * aboveFloor * projection * spectrum.magnesium;

  // Spurný et al. (2005), Figs. 4–5. Cooling can delay the Mg/Na
  // maximum in a dense, initially hot column. Use incident energy per
  // mass relative to 72 km/s and a saturating column response as proxies.
  // Split before interpolation, independently of observer and peak order.
  const heat = Math.min(1, (sample.speed / 72) ** 2);
  const hotColumn = yieldRatio * heat;
  const delayedFraction = heat * hotColumn / (1 + hotColumn);
  // Share the body's Na inventory with the head. The Fe group represents
  // unresolved low-excitation lines in the cooling column. The weights
  // divide the existing light budget and are not elemental abundances.
  const low = spectrum.iron + spectrum.sodium * sodiumRelease(sample, spectrum);
  const emittedLow = low / (low + 6 * spectrum.magnesium);
  // The early component is Mg. Extinguish the two cooling populations
  // independently, then recover their received mixture for the decay curve.
  const fast = metal * (1 - delayedFraction) * transmission.magnesium;
  const lowLight = emittedLow * transmission.low;
  const delayedGain = lowLight + (1 - emittedLow) * transmission.magnesium;
  const lowFraction = lowLight / delayedGain;
  const delayedMetal = metal * delayedFraction * delayedGain;
  const metalStrength = fast + delayedMetal;
  return { greenStrength, greenDecayRate, greenRise, redStrength, metalStrength, delayedMetal,
    depletion, lowFraction, coolingTime: coolingInterval / relativeDensity };
}
