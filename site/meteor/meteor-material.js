// SPDX-License-Identifier: AGPL-3.0-only
import { mix } from '../math.js';

// Representative material distributions, not inferred properties of a
// specific historical meteor. See docs/physics-audit.md for the observations.
// Density (kg/m³), incident dose (MJ/m²), grain radius (µm), erosion (kg/MJ)
// and first breakup pressure (kPa, using the meteor convention ρv²).
const cometary = {
  density: [350, 850], start: [0.6, 2.1], radius: [35, 130], erosion: [0.05, 0.45], pressure: [4, 28],
};
const porous = { ...cometary, density: [200, 600], pressure: [3, 17] };
const fragile = {
  density: [100, 300], start: [0.4, 1.9], radius: [15, 75], erosion: [0.15, 2.15], pressure: [0.8, 9],
};
const compact = {
  density: [1100, 1700], start: [1.2, 3.2], radius: [70, 188], erosion: [0.05, 0.45], pressure: [7, 100],
};
const streams = {
  leonids: { ...porous, radius: [15, 70], erosion: [0.05, 0.47], pressure: [2, 12], corePressure: 24 },
  perseids: { ...porous, radius: [19, 108], corePressure: 55, retainedExponent: 1.5 },
  quadrantids: compact,
  geminids: compact,
  draconids: fragile,
  andromedids: fragile,
};

// CAMO Tables D.13–14. Keep both ratios from the same fit.
// Use the fitted leading mass, since several reported losses round to 100%.
const coreFit = (massFraction, erosionRatio) => ({ massFraction, erosionRatio });
const coreFits = {
  perseids: [
    coreFit(2e-13 / 7.5e-6, 0.078 / 0.283), coreFit(3e-13 / 5.7e-6, 0.035 / 0.450),
    coreFit(2e-14 / 6.5e-6, 0.200 / 0.500), coreFit(1e-7 / 5.7e-6, 0.001 / 0.363), null,
  ],
  geminids: [
    coreFit(1e-10 / 5.9e-6, 1.043 / 0.203), coreFit(1e-9 / 3.1e-6, 0.005 / 0.246),
    coreFit(1e-10 / 2.5e-6, 0.764 / 0.241), coreFit(2e-6 / 2.6e-6, 0.020 / 0.072),
    coreFit(1e-14 / 2e-5, 0.352 / 0.093),
  ],
};

// The matrix and its strongest surviving inclusion can fail separately.
// The train sampler reserves space for each event and its neighbours.
export const maximumBreakups = 2;

// A cloud of equal spheres has A/m = 3 / (4 ρ r).
export const grainDensity = 3000;
const grainAreaPerMass = radius => 3 / (4 * grainDensity * radius * 1e-6);

export function sampleMaterial(stream, random) {
  // Unassigned synthetic flights use a generic comet. A named stream
  // must be assigned explicitly so a new preset cannot silently inherit it.
  const model = stream === undefined ? cometary : streams[stream];
  if (!model) throw RangeError(`Unknown meteor stream: ${stream}`);
  const draw = ([low, high]) => low + (high - low) * random();
  const density = draw(model.density);
  const ablation = draw([0.014, 0.032]) * 1e-6;
  const onset = draw(model.start) * 1e6;
  const radius = draw(model.radius);
  const erosion = draw(model.erosion) * 1e-6;

  // Sample the body once, outside the mass fit.
  const [low, high] = model.pressure;
  const pressure = 1000 * low * (high / low) ** random();
  // Two quadrature points approximate the size spectrum of an eroding
  // body. Coarser grains survive longer after the parent is exhausted.
  const grains = [
    { area: grainAreaPerMass(0.52 * radius), fraction: 0.62 },
    { area: grainAreaPerMass(2.2 * radius), fraction: 0.38 },
  ];
  const dust = grainAreaPerMass(draw([7, 38]));
  // Pressure failure produces a distribution of sizes. The body breaks
  // into fine dust, a coarser population that ablates more slowly and
  // a coherent survivor. Only the survivor can trigger a later failure.
  const retained = 0.01 + 0.94 * random() ** (model.retainedExponent ?? 2.5);
  const debris = retained * draw([0.05, 0.45]);
  // Observed pressure ranges constrain the scale, not a universal strength law.
  const upper = model.corePressure ? 1000 * model.corePressure : 6 * pressure;
  const strength = draw([1.6 * pressure, upper]);
  const coreDust = grainAreaPerMass(draw([15, 110]));
  const coarseArea = grainAreaPerMass(draw([110, 540]));
  const coreDensity = density * (grainDensity / density) ** random();
  const fragments = { debris, coarseArea, survivor: retained - debris, coreDensity, strength, coreDust, ceiling: upper };
  // Select a material example before fitting the mass. A null entry
  // represents uniform erosion at small sizes. No peak count is prescribed.
  const layers = coreFits[stream];
  const core = layers ? layers[Math.floor(random() * layers.length)] : null;
  return { density, ablation, onset, grains, erosion, pressure, dust, fragments, core };
}

// Conductive equilibration time scales as radius². Compare it with an
// effective heating time, expressed here as a diffusion length. This
// interpolates between small-body fits and a sheltered interior. The
// length is an effective model scale.
const thermalLength = 0.001; // m

export function erosionProfile(material, mass, radius) {
  const { density, pressure, fragments, core } = material;
  const contrast = fragments.coreDensity / density;
  const shielded = radius ** 2 / (radius ** 2 + thermalLength ** 2);
  const weight = shielded * (1 - 1 / contrast);
  // Before a failure, the coarse grains and the coherent inclusion
  // are both inside the matrix. Only the latter reinforces the body.
  const retained = fragments.survivor + fragments.debris;
  const massFraction = mix(core?.massFraction ?? 0, retained, weight);
  if (!massFraction) return null;
  // For the same heating time and temperature rise, the surface dose
  // scales with thermal effusivity √(k ρ c). Assume equal conductivity
  // and specific heat. Only the sheltered fraction needs reheating.
  const thermalContrast = Math.sqrt(contrast);
  const erosionRatio = mix(core?.erosionRatio ?? 1, 1 / thermalContrast, weight);
  const onset = material.onset * thermalContrast * weight;
  const support = fragments.survivor * weight;
  const strength = pressure + Math.max(0, fragments.strength - pressure) * support;
  const survivorStrength = mix(fragments.strength, fragments.ceiling, support);
  return { mass: mass * massFraction, erosionRatio, onset, strength, survivorStrength };
}
