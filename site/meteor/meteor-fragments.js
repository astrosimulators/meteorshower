// SPDX-License-Identifier: AGPL-3.0-only
// One synchronous integration workspace per worker. The same kernel runs
// the offline calibration tools and browser regressions.
import { densityGradient, densities, earthRadius, flightStep, luminousEfficiencyAt,
  minimumFlightAltitude, zeroMagnitudeWatts } from './meteor-environment.js';
import { erosionProfile, grainDensity } from './meteor-material.js';

async function loadKernel() {
  const url = new URL('../vendor/meteor-flight.wasm', import.meta.url);
  url.search = new URL(import.meta.url).search;
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return readFile(url);
  }
  const response = await fetch(url);
  if (!response.ok) throw Error('Flight solver unavailable (' + response.status + ')');
  return response.arrayBuffer();
}

const { instance } = await WebAssembly.instantiate(await loadKernel());
const kernel = instance.exports;
kernel._initialize();
const densityTable = kernel.environment(earthRadius, minimumFlightAltitude, flightStep,
  zeroMagnitudeWatts, grainDensity, densities.length, densityGradient);
const stride = kernel.sample_stride();
if (!densityTable || stride !== 15) throw Error('Mismatched flight solver layout');
new Float64Array(kernel.memory.buffer, densityTable, densities.length).set(densities);

// The kernel uses a fixed stack and no heap allocations. Grow sample storage
// only on a new longest trajectory. Peak-only trials need no storage.
const sampleOffset = kernel.__heap_base.value;
let records = new Float64Array(kernel.memory.buffer, sampleOffset);
let summary = new Float64Array(kernel.memory.buffer, kernel.result(), 3);

function readFlight(count) {
  const samples = new Array(count);
  // GMN photometric mass convention (Cordonnier et al., 2024, eq. 4).
  // Include the whole luminous solution before either display cut. This
  // survey proxy never replaces physical mass in the ablation equations.
  let integral = 0;
  for (let index = 0, i = 0; index < count; index++, i += stride) {
    const speed = records[i + 5], power = records[i + 8];
    integral += power / (speed * speed);
    samples[index] = {
      position: [records[i], records[i + 1], records[i + 2]],
      flux: records[i + 3], altitude: records[i + 4], speed,
      mass: records[i + 6], energy: records[i + 7], power,
      breakup: Boolean(records[i + 9]), dustAreaLoss: records[i + 10],
      dustFraction: records[i + 11], depositedMass: records[i + 12], depositionAltitude: records[i + 13],
      dragFraction: records[i + 14],
    };
  }
  const photometricMass = 2 * flightStep * integral / (0.007 * 1000 ** 2);
  return { samples, photometricMass, peak: summary[0], peakIndex: summary[1], peakPower: summary[2] };
}

// The peak search and final recording share one synchronous kernel
// session. Install the immutable chord and composition once per fit.
export function prepareFlight(path, entry, material) {
  const { grains: [fine, large], fragments, density, dust } = material;
  kernel.trajectory(...path.start, ...path.incoming, path.observerRadius, path.airPathLength,
    ...path.extinctionSite, entry * 1000, luminousEfficiencyAt(entry), path.horizonZ ?? 0);
  kernel.composition(material.ablation, material.onset, material.erosion, fragments.debris,
    fragments.coarseArea, fragments.survivor, fragments.coreDensity, fragments.coreDust,
    fine.area, fine.fraction, large.area, large.fraction);
  return function integrate(initialMass, record, fitTarget = 0, tolerance = 0) {
    const radius = Math.cbrt(3 * initialMass / (4 * Math.PI * density));
    const area = Math.PI * radius * radius;
    const layer = erosionProfile(material, initialMass, Math.sqrt(area / Math.PI));
    for (;;) {
      const count = kernel.integrate(initialMass, area, layer?.strength ?? material.pressure, dust,
        layer?.mass ?? 0, layer?.erosionRatio ?? 0, layer?.onset ?? 0, layer?.survivorStrength ?? fragments.strength,
        record ? sampleOffset : 0, Math.floor(records.length / stride));
      if (count >= 0) {
        // A near-target trial may still miss after a breakup. Leave its
        // recording in the reusable buffer instead of allocating JS samples.
        const peak = summary[0];
        const accepted = record && (!fitTarget || Math.abs(Math.log(peak / fitTarget)) <= tolerance);
        if (accepted) return readFlight(count);
        return { samples: [], peak, peakIndex: summary[1], peakPower: summary[2] };
      }
      kernel.memory.grow(kernel.memory.buffer.byteLength / 65536);
      records = new Float64Array(kernel.memory.buffer, sampleOffset);
      summary = new Float64Array(kernel.memory.buffer, kernel.result(), 3);
    }
  };
}
