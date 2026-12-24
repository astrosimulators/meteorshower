// SPDX-License-Identifier: AGPL-3.0-only
// Catalytic ozone consumption by an illustrative CI-like vapor mixture.
// A common inventory constrains access to oxidant. The reaction rates do
// not predict the individual photon yields or the blend's visible color.
const temperature = 190; // K
const atomicMassMg = 1.66054e-21;
const ozoneDemand = (fraction, mass, rate, activation) =>
  fraction / (mass * atomicMassMg) * rate * Math.exp(-activation / temperature);
const demandPerMg = // m³/(mg s) of ablated material
  ozoneDemand(0.182, 55.845, 2.94e-16, 174) // Fe
  + ozoneDemand(0.0926, 24.305, 2.3e-16, 139) // Mg
  + ozoneDemand(0.005, 22.990, 1.1e-15, 116); // Na

// Shared by the deposition lifetime bound, CPU culling and GLSL emission.
// Times in s, decay rates in 1/s, widths in km and diffusion in km²/s.
export const trainEmission = Object.freeze({
  // Bounds both unquenched oxygen and delayed metal emission.
  promptEnd: 10,
  redRise: 0.03,
  // Borovička and Jenniskens (2000), Fig. 8 and §6, log10 intensity per second.
  redLogDecayRate: 1.2,
  // Two short-lived metal components. The longer chemical train
  // below has its own formation criterion and light curve.
  metalRise: 0.075,
  metalDecay: 5.8,
  // Approximate the delayed Mg rise and decline in Spurný et al. (2005), Fig. 5.
  delayedRise: 0.24,
  delayedDecay: 1.05,
  // With the same rise, the lower-excitation blend retains ~65% of its
  // first-second light in the next second, versus ~50% for Mg in Fig. 5.
  lowDecay: 0.77,
  // Approximate relaxation within the Mg pool, using the Mg I upper
  // levels at 517 and 457 nm and an empirical inverse-temperature slope.
  excitationLoss: 1.6 * (5.1 - 2.71),
  exchangeScale: 2 * Math.PI * 1e6 / demandPerMg, // (mg/m) s/km²
  // Effective relative source yield. This is an empirical calibration
  // of the two inventories, not an absolute photon production rate.
  columnKnee: 0.0005, // mg/m
  columnGain: 0.135,
  recombinationScale: 0.46,
  recombinationStep: 0.9, // s per stage in a two-stage rise
  fastPlasmaDecay: 10,
  slowPlasmaDecay: 22,
  continuumScale: 0.35,
  continuumRise: 16,
  minContactRate: 0.12,
  maxContactRate: 1.5,
  continuumDecayFraction: 0.80,
  columnFadeStart: 0.72,
  mixingStart: 2,
  mixingTime: 12,
  minLoss: 0.55,
  maxLoss: 1.65,
  // Approximate early full separation rate of the two bright rims.
  splitStart: 8,
  splitSpeed: 0.0105,
  maxSkew: 0.48, // fractional difference of the two half-widths from their mean
  mixedDiffusion: 0.000274, // empirical transition to a single diffuse column
  splitTime: 85,
  initialSigma: 0.020, // km before turbulent mixing
  expandedSigma: 0.255,
  quietDiffusion: 0.000012,
  turbulentDiffusion: 0.0009,
});

// A quartic profile stretched on one side shifts its centroid by
// 5/8 of the stretch. The recentered support grows by the remaining 3/8.
export const wingExtension = 3 / 8 * trainEmission.maxSkew;

// Monotone upper bound from unrestricted vapor for both column phases.
// Rationalized to avoid cancellation at very low densities.
export function columnYield(column) {
  const x = column / trainEmission.columnKnee;
  const light = trainEmission.columnGain * Math.sqrt(x / (1 + Math.sqrt(1 + x)));
  return light / Math.sqrt(1 + light);
}
