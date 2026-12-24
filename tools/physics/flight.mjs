// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { extinctionAt, vacuum, visualTransmission } from '../../site/sky/extinction.js';
import { dot } from '../../site/math.js';
import { brightestPossibleMagnitude, entryEscapeSpeed, flightStep } from '../../site/meteor/meteor-environment.js';
import { fluxIlluminance, magnitudeFlux } from '../../site/sky/photometry.js';
import { buildCountedMagnitudes, countedMagnitude } from '../../site/meteor/meteor-sampling.js';
import { prepareFlight } from '../../site/meteor/meteor-fragments.js';
import { sampleMaterial } from '../../site/meteor/meteor-material.js';
import { createShowerState } from '../../site/showers/shower-state.js';
import { createObservingConditions } from '../../site/sky/observing-conditions.js';
import { solveFlight } from '../../site/meteor/meteor-flight.js';
import { simulateMeteor } from '../../site/meteor/meteor-ablation.js';
import { createFlightHead, sampleFlight } from '../../site/meteor/flight-exposure.js';
import { streak } from '../../site/meteor/meteor-light.js';
import { packFlight } from '../../site/meteor/meteor-packing.js';
import { rgba, recordsPerRow, trailField, trailTexels, wakeBlockSize } from '../../site/meteor/meteor-gpu-layout.js';
import {
  packedFlight, sampleHead, radiant, elevation, point, seededRandom, spectrum, example, transmissionAt, siteExtinction, maxima, trail,
} from './fixtures.mjs';

// Exercise the same request the worker receives, including speed scatter
// near the physical endpoints and the rate sampler's energy bound.
const showers = createShowerState();
showers.select('draconids-1933');
const draconids = showers.reference;
const conditions = createObservingConditions();
for (const speed of [11, draconids.speedCeiling]) {
  const { flight } = conditions({ radiant, elevation, luminance: 0.00025, zhr: 200000,
    preset: { ...draconids, speed }, display: { limitingMagnitude: 'auto', showTrains: false } });
  assert.equal(flight.speedCeiling, draconids.speedCeiling);
  assert.equal(flight.distribution.brightest,
    brightestPossibleMagnitude(speed, draconids.maximumMass, elevation, draconids.speedCeiling));
  const speeds = Array.from({ length: 12 }, (_, seed) =>
    solveFlight({ seed, magnitude: 1, point }, flight).solved.entry);
  assert(Math.min(...speeds) >= entryEscapeSpeed && Math.max(...speeds) <= draconids.speedCeiling);
  assert(speeds.includes(speed === 11 ? entryEscapeSpeed : draconids.speedCeiling));
  assert(new Set(speeds).size > 1);
}

const integrateFlight = (path, entry, material, mass, record) =>
  prepareFlight(path, entry, material)(mass, record);

assert.throws(() => sampleMaterial('unknown', Math.random), RangeError);

function calculate(entry, magnitude) {
  const event = simulateMeteor({ radiant, entry, magnitude, elevation, point,
    maximumMass: 3.4, random: seededRandom(210) });
  assert(event, `Missing flight at ${entry} km/s, mag ${magnitude}`);
  assert(Math.abs(event.magnitude - magnitude) < 0.12, 'Flight must reach the sampled visual magnitude');
  assert(event.samples.every((sample, index, samples) => {
    if (!index) return true;
    const previous = samples[index - 1];
    return sample.mass <= previous.mass * (1 + 1e-12)
      && sample.energy <= previous.energy * (1 + 1e-12)
      && sample.speed > 0 && sample.speed <= event.entry
      && sample.altitude <= previous.altitude;
  }), 'Mass, kinetic energy, and height must decrease over this descending flight');
  const first = event.samples[0].position;
  const last = event.samples.at(-1).position;
  const incoming = first.map((component, index) => component - last[index]);
  assert(dot(incoming, radiant) / Math.hypot(...incoming) > 0.995, 'Flight must track back to the radiant');
  return event.samples.length;
}

const geminid = calculate(35, -0.4);
const perseid = calculate(59, -0.4);
assert(perseid < geminid);
for (const [speed, magnitude] of [[11, -0.4], [35, 6.5], [59, 5.5], [72, 6.5]]) calculate(speed, magnitude);
for (const speed of [35, 59]) {
  for (const magnitude of [-1.5, -6, -8]) calculate(speed, magnitude);
}
assert.equal(fluxIlluminance(magnitudeFlux(0)), 2.54e-6);
assert.equal(fluxIlluminance(magnitudeFlux(-5)) / fluxIlluminance(magnitudeFlux(0)), 100);
assert(Math.abs(fluxIlluminance(magnitudeFlux(-12.7)) - 0.305) < 0.01);
assert.equal(simulateMeteor({ radiant, entry: 71, magnitude: -26.7, elevation, point,
  maximumMass: 7.3, random: seededRandom(210) }), null,
  'The shower-mass ablation model should reject an unattainable flash');

const brightest = brightestPossibleMagnitude(59, 3.4, elevation);
const flatBrightness = buildCountedMagnitudes(6.5, 1, brightest);
assert(countedMagnitude(flatBrightness, () => 0.999) < -6,
  'The visual sample can include physically reachable fireballs brighter than magnitude −6');
const limitedMeteor = simulateMeteor({ radiant, entry: 59, distribution: flatBrightness,
  magnitude: countedMagnitude(flatBrightness, () => 0.999),
  elevation, point, maximumMass: 3.4, random: () => 0.999 });
assert(limitedMeteor && limitedMeteor.magnitude > brightest,
  'An overbright draw should be resampled within the range the trajectory can produce');
assert(limitedMeteor.samples[0].mass <= 3.4);

// Full 550 nm path, including the nonzero zenith loss.
for (const [degrees, expected] of [[0, 0.014914883], [1, 0.045998545], [2, 0.091776740],
  [5, 0.254754510], [30, 0.757042698], [90, 0.869451958]]) {
  assert(Math.abs(transmissionAt(degrees, extinctionAt(0)) - expected) < 1e-8);
}
assert.deepEqual(example.extinctionSite, siteExtinction);
// An isolated body still obeys the analytic mass–velocity relation.
// A fragment ensemble obeys the same energy budget summed over all bodies.
const vertical = { start: [0, 0, 145], incoming: [0, 0, -1], observerRadius: 6371,
  airPathLength: 13032, extinctionSite: extinctionAt(0) };
// A peak-only trial must find exactly the peak of a complete solve.
// Exercise approaching, grazing and departing rays with breakups, erosion
// and a wide range of mass-to-area ratios.
for (const [stream, speed] of [['draconids', 11], ['draconids', 23], ['geminids', 35],
  ['perseids', 59], ['leonids', 72]]) {
  const random = seededRandom(324);
  for (const slope of [0.08, 0.23, 0.57, 0.98]) {
    const incoming = [Math.sqrt(1 - slope ** 2), 0, -slope];
    for (const x of [-450, 160]) {
      const z = Math.sqrt((6371 + 145) ** 2 - x ** 2);
      const path = { ...vertical, start: [x, 0, z - 6371], incoming,
        airPathLength: -2 * dot([x, 0, z], incoming) };
      for (const mass of [1e-6, 0.002, 1, 7.3]) {
        const body = sampleMaterial(stream, random);
        const trial = integrateFlight(path, speed, body, mass, false);
        const full = integrateFlight(path, speed, body, mass, true);
        assert.equal(trial.peak, full.peak);
        assert.equal(trial.peakIndex, full.peakIndex);
        const massProxy = full.samples.reduce((sum, s) => sum + 2 * s.power * flightStep
          / (0.007 * (s.speed * 1000) ** 2), 0);
        assert(Math.abs(massProxy - full.photometricMass) <= 1e-12 * massProxy);
      }
    }
  }
}

const material = sampleMaterial('perseids', seededRandom(9));
const intact = { ...material, erosion: 0, onset: Infinity, pressure: Infinity };
const initialMass = 0.03;
const isolated = integrateFlight(vertical, 59, intact, initialMass, true);
for (const sample of isolated.samples) {
  const squaredSpeed = 2 * sample.energy / sample.mass;
  assert(Math.abs(Math.log(sample.mass / initialMass) - intact.ablation * (squaredSpeed - 59000 ** 2) / 2) < 1e-9);
  // Exact kinetic energy carried by the vapor in a one-body step.
  const lost = sample.power * flightStep / (0.012 * (59 / 40) ** 1.45);
  const vapor = 0.5 * sample.depositedMass * squaredSpeed;
  assert(Math.abs((1 - sample.dragFraction) * lost - vapor) < 1e-10 * lost);
  const expected = sample.power / 1500 * (100 / sample.position[2]) ** 2 * visualTransmission(1, extinctionAt(0));
  assert(Math.abs(sample.flux - expected) < 1e-12 * expected);
  assert(!sample.breakup);
  assert.equal(sample.dustFraction, 0);
  assert.equal(sample.dustAreaLoss, 0);
}
// Hold the physical flight fixed, rather than asking the fitter for
// the same apparent magnitude at two different angles.
for (const x of [400, 700, 950]) {
  const z = Math.sqrt((6371 + 145) ** 2 - x ** 2);
  const path = { ...vertical, start: [x, 0, z - 6371], airPathLength: 2 * z };
  const flight = integrateFlight(path, 59, intact, initialMass, true);
  const clear = integrateFlight({ ...path, extinctionSite: vacuum }, 59, intact, initialMass, true);
  const sample = flight.samples[flight.peakIndex];
  const source = clear.samples[flight.peakIndex];
  const transmission = visualTransmission(sample.position[2] / Math.hypot(...sample.position), extinctionAt(0));
  assert(sample.power > 0 && sample.power === source.power);
  assert(Math.abs(sample.flux / source.flux - transmission) < 1e-10);
}

// The worker tints the point at each sample. V-band flux has already
// passed through the column, so packing must preserve it exactly.
for (const elevationKm of [0, 3]) {
  const k = extinctionAt(elevationKm);
  let previous = -1;
  for (const angle of [1, 2, 5, 15, 30, 60, 90]) {
    const a = angle * Math.PI / 180;
    const sample = { ...trail.samples[0], position: [0, 100 * Math.cos(a), 100 * Math.sin(a)] };
    const head = extinctionSite => sampleHead({ ...trail, extinctionSite,
      samples: Array(10).fill(sample) }, 4 * trail.dt);
    const transmitted = head(k), intrinsic = head(vacuum);
    const blueToRed = h => (h.color[2] / h.color[0]) ** 2;
    assert.equal(transmitted.flux, sample.flux);
    // Differential extinction is spectral. An extreme low-altitude
    // blue channel may reach the gamut edge, so compare B/R.
    const ratio = blueToRed(transmitted) / blueToRed(intrinsic);
    assert(ratio > previous && ratio < 1);
    previous = ratio;
  }
}

// Same entry, same mass and no pressure failures. A resistant interior
// can survive the first grain release and peak in denser air.
const compactBody = sampleMaterial('geminids', () => 0.1);
const layered = { ...compactBody, pressure: Infinity,
  fragments: { ...compactBody.fragments, coreDensity: compactBody.density },
  core: sampleMaterial('geminids', () => 0.65).core };
const eroding = integrateFlight(vertical, 35, layered, 0.02, true);
const uniform = integrateFlight(vertical, 35, { ...layered, core: null }, 0.02, true);

const powers = eroding.samples.map(p => p.power);
const erosionPeaks = maxima(powers);
assert.equal(maxima(uniform.samples.map(p => p.power)).length, 1);
assert.equal(erosionPeaks.length, 2);
assert(Math.min(...powers.slice(...erosionPeaks)) < 0.8 * powers[erosionPeaks[0]]);
assert(eroding.samples.every(p => !p.breakup && !p.dustFraction));
assert.equal(eroding.peak, integrateFlight(vertical, 35, layered, 0.02, false).peak);
// Same initial mass and grain spectrum. Removing the density contrast
// removes thermal shielding. Neither calculation permits pressure flashes.
// Check both shallow shoulders and well-separated peaks.
for (const [stream, entry, seed, resolved] of [
  ['perseids', 59, 71, true], ['leonids', 71, 92, true],
  ['perseids', 59, 724, false], ['leonids', 71, 2025, false],
]) {
  const body = { ...sampleMaterial(stream, seededRandom(seed)), pressure: Infinity };
  const exposed = { ...body, fragments: { ...body.fragments, coreDensity: body.density } };
  const mass = 0.003;
  const cooled = integrateFlight(vertical, entry, body, mass, true);
  const power = cooled.samples.map(s => s.power);
  const lobes = maxima(power).filter(i => power[i] > 0.1 * cooled.peakPower);
  assert.equal(lobes.length, 2);
  const trough = Math.min(...power.slice(...lobes));
  assert.equal(trough < magnitudeFlux(0.5) * Math.min(...lobes.map(i => power[i])), resolved);
  assert(cooled.samples.every(s => !s.breakup && !s.dustFraction));
  assert.equal(cooled.peak, integrateFlight(vertical, entry, body, mass, false).peak);
  const control = integrateFlight(vertical, entry, exposed, mass, true);
  assert.equal(maxima(control.samples.map(s => s.power)).filter(i => control.samples[i].power > 0.1 * control.peakPower).length, 1);
}
const split = integrateFlight(vertical, 59, material, initialMass, true);
assert.equal(split.peak, integrateFlight(vertical, 59, material, initialMass, false).peak);
assert(split.samples.filter(sample => sample.breakup).length >= 2);
assert(split.samples.some(sample => sample.dustFraction > 0.5 && sample.dustAreaLoss > 0));
assert(split.samples.every(p => p.dustAreaLoss >= 0 && (p.dustFraction > 0 || !p.dustAreaLoss)));
assert(split.samples.every(sample => sample.dustFraction >= 0 && sample.dustFraction <= 1 + 1e-12));
// This particular matrix releases enough dust to flare, then one
// survivor flares again. Verify separate peaks even at phone cadence.
const flareFlight = packedFlight({ ...split, extinctionSite: vertical.extinctionSite, dt: flightStep, spectrum });
for (const fps of [30, 60, 120]) {
  const flux = [];
  for (let frame = 0; frame / fps < (flareFlight.sampleCount - 1) * flightStep; frame++) {
    flux.push(sampleFlight(flareFlight, frame / fps, createFlightHead(), 1 / fps).flux);
  }
  const first = flux.indexOf(Math.max(...flux));
  const second = flux.findIndex((f, i) => i - first >= fps * 0.05 && f > flux[i - 1] && f > flux[i + 1]
    && f >= flux[first] * magnitudeFlux(3));
  assert(second > first && Math.min(...flux.slice(first, second)) < flux[second] * magnitudeFlux(0.2),
    `A second peak survives at ${fps} fps`);
}
for (const { samples, entry = 59 } of [example, split, isolated, { ...eroding, entry: 35 }]) {
  const efficiency = Math.min(0.04, Math.max(0.002, 0.012 * (entry / 40) ** 1.45));
  for (let i = 0; i < samples.length - 1; i++) {
    const sample = samples[i], next = samples[i + 1];
    assert(Math.abs(flightStep * sample.power - (sample.energy - next.energy) * efficiency)
      < samples[0].energy * 1e-12);
  }
}
// An unresolved flash should deliver the same time-integrated light
// regardless of frame phase or refresh rate.
const impulse = packedFlight({ peak: 100, peakIndex: 16, dt: 0.0125, spectrum, extinctionSite: vacuum, samples: Array.from({ length: 33 }, (_, i) => ({
  position: [0, 0, 105], flux: i === 16 ? 100 : 0, altitude: 105, speed: 71, dragFraction: 0.016, depositedMass: 1e-5, mass: 0.01, power: 1500,
})) });
for (const fps of [24, 30, 60, 90, 120]) {
  for (const phase of [0, 0.25, 0.5, 0.875]) {
    let dose = 0;
    for (let frame = phase; frame / fps < 0.39; frame++) {
      dose += sampleFlight(impulse, frame / fps, createFlightHead(), 1 / fps).flux / fps;
    }
    assert(Math.abs(dose - impulse.dt * 100) < 1e-10);
  }
}

// A flat light curve isolates the taper stored in the production GPU atlas.
const packedTrail = packFlight(trail).wake;
assert.equal(packedTrail.length, recordsPerRow * trailTexels * rgba);
const taper = index => packedTrail[(index * trailTexels + trailField.light) * rgba + 2];
assert(taper(0) < 0.04 && taper(39) < 0.04 && taper(19) === 1);
assert.equal(taper(0), taper(39));

// A rejected block must be past the end of every prompt tip and
// subthreshold even without the shader's additional terminal taper.
let fadedSpans = 0;
for (const speed of [11, 23, 35, 59, 71]) {
  for (const magnitude of [-4, 0, 5]) {
    const meteor = simulateMeteor({ radiant, entry: speed, magnitude, elevation, point,
      maximumMass: 7.3, random: seededRandom(210) });
    const { wake, wakeEnds } = packFlight(meteor);
    const count = meteor.samples.length - 1;
    assert.equal(wakeEnds.length, Math.ceil(count / wakeBlockSize));
    for (let i = 0; i <= count; i++) {
      const offset = (i * trailTexels + trailField.position) * rgba;
      assert.deepEqual(Array.from(wake.subarray(offset, offset + 3)), meteor.samples[i].position.map(Math.fround));
    }
    for (let i = 0; i < count; i++) {
      const at = i * trailTexels * rgba;
      const deposited = wake[at + trailField.position * rgba + 3];
      const duration = wake[at + trailField.colors * rgba + 2];
      const brightness = wake[at + trailField.colors * rgba + 3];
      const lag = Math.fround(wakeEnds[Math.floor(i / wakeBlockSize)] - deposited);
      if (lag >= duration) continue;
      assert(lag >= streak.fadeEnd);
      assert(brightness * Math.exp(-streak.decay * lag / duration) <= streak.cutoff);
      fadedSpans++;
    }
  }
}
assert(fadedSpans > 0, 'Flight packet should identify faded wake spans');
