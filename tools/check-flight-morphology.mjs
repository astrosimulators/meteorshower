// SPDX-License-Identifier: AGPL-3.0-only
// Controlled light-curve diagnostics. None of the thresholds in this file
// select events or change the light produced by the simulator.
import assert from 'node:assert/strict';
import { solveFlight } from '../site/meteor/meteor-flight.js';
import { buildCountedMagnitudes, buildMeteorField, countedMagnitude, meteorFieldTarget } from '../site/meteor/meteor-sampling.js';
import { brightestPossibleMagnitude } from '../site/meteor/meteor-environment.js';
import { fluxMagnitude, magnitudeFlux } from '../site/sky/photometry.js';
import { packFlight } from '../site/meteor/meteor-packing.js';
import { createFlightHead, sampleFlight } from '../site/meteor/flight-exposure.js';
import { createShowerState } from '../site/showers/shower-state.js';
import { trainEmission } from '../site/meteor/train-emission.js';
import { promptLines, trainProfile } from './train-optics-reference.mjs';
import { observe } from './afterglow-visibility.mjs';
import { surveySkies } from './afterglow-sky.mjs';

const skies = surveySkies().slice(0, 1);

const dip = magnitudeFlux(0.5);
const cadences = [8, 15, 30, 60, 120];

// Keep one summit per resolved lobe. A little ripple on a large peak
// should neither hide the neighbouring peak nor count as another one.
function lobes(values, floor) {
  const peaks = [];
  for (let i = 1; i < values.length - 1; i++) {
    if (values[i] < floor || values[i] <= values[i - 1] || values[i] < values[i + 1]) continue;
    const last = peaks.at(-1);
    if (last !== undefined) {
      const valley = Math.min(...values.slice(last, i));
      if (valley > dip * Math.min(values[last], values[i])) {
        if (values[i] > values[last]) peaks[peaks.length - 1] = i;
        continue;
      }
    }
    peaks.push(i);
  }
  return peaks;
}

// Full width at half prominence. A smooth lobe may be asymmetric.
function broad(values, i, valley) {
  const half = (values[i] + valley) / 2;
  let left = i, right = i;
  while (left && values[left - 1] >= half) left--;
  while (right + 1 < values.length && values[right + 1] >= half) right++;
  return right - left >= 3;
}

function gradualPair(samples, flux, first, second) {
  // Reject a pressure event or significant light from newly released
  // debris on either lobe, including the approach to the first peak.
  const start = Math.max(0, first - 3);
  if (samples.slice(start, second + 3).some(s => s.breakup || s.dustFraction > 0.1)) return false;
  const valley = Math.min(...flux.slice(first, second));
  const bottom = flux.indexOf(valley, first);
  if (bottom - first < 2 || second - bottom < 2) return false;
  // Check that the dip is in emitted power too. Changes in distance
  // or extinction alone do not qualify as two phases of ablation.
  if (samples[bottom].power > dip * Math.min(samples[first].power, samples[second].power)) return false;
  for (const i of [first, second]) {
    if (!broad(flux, i, valley)) return false;
    const from = i === first ? start : bottom;
    const rise = fluxMagnitude(flux[from] / flux[i]);
    if (rise > samples[from].altitude - samples[i].altitude) return false;
  }
  return true;
}

function impulsivePeak(samples, flux, i) {
  // A pressure failure alone need not produce a measurable flash. Require
  // a rapid rise, a fall, and a substantial contribution from its dust.
  return samples[i].dustFraction >= 0.35
    && Math.min(...flux.slice(Math.max(0, i - 2), i)) <= dip * flux[i]
    && Math.min(...flux.slice(i + 1, i + 5)) <= dip * flux[i];
}

// Classify the gas against the moving head's two phases without assuming
// the second peak is brighter, lower, or the global maximum. Use the
// intervening minimum as the boundary, in the flight's own clock.
function followPair(stats, train, dt, flux, [first, second]) {
  if (flux[second] > flux[first]) stats.secondBrighter++;
  if (!train) return;
  const trough = flux.indexOf(Math.min(...flux.slice(first, second)), first) * dt;
  const phase = p => p.depositedAt < trough ? 0 : 1;
  const signal = offset => {
    const levels = [0, 0];
    for (const p of train.track) {
      const age = second * dt + offset - p.depositedAt;
      const light = offset < 1 ? promptLines(p, age).signal : trainProfile(p, age, train.duration)?.alpha ?? 0;
      levels[phase(p)] = Math.max(levels[phase(p)], light);
    }
    return levels;
  };
  const [a, b] = signal(0.5);
  if (Math.min(a, b) >= 1 && Math.max(a, b) < 2 * Math.min(a, b)) stats.balanced++;
  // At a common clock time, find the last detectable short glow in
  // each section. Exclude the persistent layer even on long trains.
  const ends = [0, 0];
  for (const p of train.track) {
    const side = phase(p);
    const initialAge = second * dt - p.depositedAt;
    for (let tick = ends[side] + 1; tick / 40 + initialAge < train.duration; tick++) {
      const age = initialAge + tick / 40;
      if (age >= trainEmission.promptEnd) break;
      if (promptLines(p, age).signal >= 1) ends[side] = tick;
    }
  }
  if (Math.min(...ends) > 0) {
    stats.bothGlow++;
    if (Math.max(...ends) <= 1.5 * Math.min(...ends)) stats.similarEnd++;
  }
  if (train.persistent) {
    stats.long++;
    const [early, late] = signal(8);
    if (late > early) stats.lateSecond++;
  }
}

function resolvedAt(meteor, pairs, fps, phase) {
  const head = createFlightHead();
  const flux = [];
  for (let frame = phase; sampleFlight(meteor, frame / fps, head, 1 / fps); frame++) flux.push(head.flux);
  const peaks = lobes(flux, 0.1 * Math.max(...flux));
  // Match both summits of the original pair after exposure integration.
  const near = (index, frame) => Math.abs((frame + phase) / fps - index * meteor.dt) <= 1 / fps + meteor.dt;
  return pairs.some(([a, b]) => peaks.some((p, i) => i && near(a, peaks[i - 1]) && near(b, p)));
}

// Identical spacing, different physics. The two smooth rises below are
// only 100 ms apart. Replacing them with impulses changes the result.
const ramp = [1, 3, 6, 9, 10, 9, 7, 4, 3, 4, 6, 8, 9, 8, 6, 4, 2];
const synthetic = ramp.map((power, i) => ({ power, altitude: 110 - i / 2, dustFraction: 0 }));
assert(gradualPair(synthetic, ramp, 4, 12));
assert(!impulsivePeak(synthetic, ramp, 4));
for (const i of [4, 12]) {
  synthetic[i].breakup = true;
  synthetic[i].dustFraction = 0.7;
  ramp[i] *= 3;
  synthetic[i].power = ramp[i];
  assert(impulsivePeak(synthetic, ramp, i));
}
assert(!gradualPair(synthetic, ramp, 4, 12));

function lightCurve({ samples, peak }, floor = 0) {
  const flux = samples.map(s => s.flux);
  const peaks = lobes(flux, Math.max(floor, 0.1 * peak));
  const pairs = [];
  for (let i = 1; i < peaks.length; i++) {
    const a = peaks[i - 1], b = peaks[i];
    if (gradualPair(samples, flux, a, b)) pairs.push([a, b]);
  }
  return { flux, peaks, pairs };
}

const { presets } = createShowerState();
const count = 500;

function survey(id, magnitude) {
  const { stream, speed: entry, maximumMass } = presets[id];
  const stats = { smooth: 0, clean: 0, smoothOnly: 0, flare: 0, double: 0, close: 0, glow: 0, glowOnly: 0,
    secondBrighter: 0, balanced: 0, long: 0, lateSecond: 0, bothGlow: 0, similarEnd: 0,
    single: 0, deep: 0 };
  const playback = cadences.map(() => 0);
  for (let seed = 1; seed <= count; seed++) {
    const altitude = (30 + seed * 19 % 51) * Math.PI / 180;
    const event = solveFlight({ seed, magnitude, point: [0, 99, 98.24] }, {
      radiant: [Math.cos(altitude), 0, Math.sin(altitude)], stream, entry, maximumMass, elevation: 0, showTrains: true,
    });
    assert(event, `${id} ${magnitude} seed ${seed} failed to fit`);
    const { solved, deposition } = event;
    const { dt, samples } = solved;
    const { flux, peaks, pairs } = lightCurve(solved);
    if (pairs.length) {
      stats.smooth++;
      followPair(stats, deposition, dt, flux, pairs[0]);
      if (!samples.some(s => s.breakup)) stats.clean++;
      const { heads, envelope } = packFlight(solved);
      const meteor = { samples: heads, envelope, sampleCount: samples.length, dt };
      for (const [i, fps] of cadences.entries()) {
        if (resolvedAt(meteor, pairs, fps, seed * 0.61803398875 % 1)) playback[i]++;
      }
    }
    // Match a sharp maximum to at most one pressure event. Never count
    // a ripple from the same dust release as a second flash.
    const flares = [];
    for (const i of peaks) {
      if (!impulsivePeak(samples, flux, i)) continue;
      const start = Math.max((flares.at(-1) ?? -1) + 1, i - 2);
      if (samples.slice(start, i + 1).some(s => s.breakup)) flares.push(i);
    }
    if (pairs.length && !flares.length) stats.smoothOnly++;
    if (flares.length) stats.flare++;
    if (flares.length > 1) {
      stats.double++;
      // Timing describes already identified impulsive flares only.
      if ((flares[1] - flares[0]) * dt < 0.15) stats.close++;
    }
    const [result] = observe(event, skies);
    if (result.single >= 1) stats.single++;
    if (result.deep >= 1) stats.deep++;
    if (result.sustained >= 1) {
      stats.glow++;
      if (peaks.length === 1) stats.glowOnly++;
    }
  }
  console.log(stream, magnitude, count, ...Object.values(stats), ...playback);
  return { ...stats, playback };
}

console.log('stream mag n smooth noBreakup smoothWithoutFlare flare multipleFlare closeFlare splitGlow singleHeadSplitGlow',
  'secondBrighter comparableAt500ms persistent secondAt8s bothGlow similarEnd singleWindow deep', ...cadences);
for (const id of ['perseids', 'leonids-2001']) {
  const results = [0, -1, -2, -3, -4, -5, -6, -7, -9].map(mag => survey(id, mag));
  for (const r of results.slice(0, 2)) {
    assert(r.clean && r.playback[cadences.indexOf(60)], `${id} lost gradual peaks on ordinary meteors`);
  }
  assert(results.some(r => r.balanced && r.similarEnd && r.lateSecond), `${id} lost its second train section`);
  for (const [i, fps] of cadences.entries()) {
    if (fps < 30) continue;
    assert(results.some(r => r.playback[i] > 0), `${id} lost all gradual pairs at ${fps} fps`);
  }
  for (const key of ['clean', 'double', 'glowOnly']) {
    assert(results.some(r => r[key] > 0), `${id} missing ${key}`);
  }
}

// A slower cross-check for differences between preset populations. The
// fixed-brightness survey above deliberately overrepresents fireballs.
function surveyPopulation(id, size, state = 54716, firstSeed = 1) {
  const { stream, speed: entry, maximumMass, targetAltitude, r } = presets[id];
  const angle = 50 * Math.PI / 180;
  const radiant = [Math.cos(angle), 0, Math.sin(angle)];
  const field = buildMeteorField(0, r, angle, targetAltitude);
  const distribution = buildCountedMagnitudes(6.5, r, brightestPossibleMagnitude(entry, maximumMass, 0));
  const settings = { stream, entry, maximumMass, radiant, distribution, elevation: 0, showTrains: true };
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let solved = 0, smooth = 0, sustained = 0;
  const bins = Array.from({ length: 5 }, () => ({ count: 0, smooth: 0, sustained: 0, bothChannels: 0 }));
  for (let seed = firstSeed; seed < firstSeed + size; seed++) {
    const magnitude = countedMagnitude(distribution, random);
    const point = meteorFieldTarget(field, random(), random());
    const event = solveFlight({ seed, magnitude, point }, settings);
    if (!event) continue;
    solved++;
    const pair = lightCurve(event.solved, magnitudeFlux(6.5)).pairs.length > 0;
    const resolved = observe(event, skies)[0].sustained >= 1;
    if (pair) smooth++;
    if (resolved) sustained++;
    if (event.solved.magnitude > -1) continue;
    const bin = bins[Math.min(4, Math.floor(-event.solved.magnitude) - 1)];
    bin.count++;
    if (pair) bin.smooth++;
    if (!resolved) continue;
    bin.sustained++;
    // Test whether either line alone can account for the split.
    const survives = patch => observe({ solved: event.solved, deposition: {
      track: event.deposition.track.map(point => ({ ...point, ...patch })),
    } }, skies)[0].sustained >= 1;
    if (!survives({ greenStrength: 0 }) && !survives({ metalStrength: 0, delayedMetal: 0 })) bin.bothChannels++;
  }
  console.log(id, { size, solved, smooth, sustained });
  console.log(id, 'bright bins from −1 to ≤ −5', JSON.stringify(bins));
  assert(solved > 0.99 * size);
}

// Independent larger draw for the brightness trend, outside the reference seeds.
if (process.argv.includes('--perseid-sample')) surveyPopulation('perseids', 100000, 805187, 60001);

if (process.argv.includes('--population')) {
  for (const id of ['perseids', 'leonids-2001', 'leonids-1966']) surveyPopulation(id, 20000);
  for (const id of ['geminids', 'quadrantids', 'draconids-1933', 'andromedids-1872']) surveyPopulation(id, 2500);
}
