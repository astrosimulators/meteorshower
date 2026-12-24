// SPDX-License-Identifier: AGPL-3.0-only
import { simulateMeteor } from './meteor-ablation.js';
import { createMeteorTrain } from './meteor-train.js';
import { compactTrain, packFlight, trainBounds, trainLength, wakeLength } from './meteor-packing.js';
import { flightStride } from './meteor-batch.js';

// Keep the physical flight and deposition together until packing. Tests
// can inspect the same light curve without adding data to worker messages.
export function solveFlight({ magnitude, point, seed }, request, onReject) {
  const { radiant, stream, entry, speedCeiling, distribution, maximumMass, elevation, horizonZ, showTrains } = request;
  let state = seed;
  const random = () => {
    state = (state + 0x6D2B79F5) | 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
  };
  const solved = simulateMeteor({ radiant, stream, entry, speedCeiling, magnitude, distribution,
    maximumMass, elevation, horizonZ, point, random }, onReject);
  if (!solved) return null;
  const deposition = showTrains ? createMeteorTrain(solved, { random, atmosphere: request.atmosphere }) : null;
  return { solved, deposition };
}

// Size once, then write directly into the two transferable buffers.
// A long grazing trajectory needs no intermediate copy of its atlas.
export function solveMeteorBatch(request) {
  const flights = [];
  // Send sparse counts with the existing batch, never per-flight diagnostics.
  let rejections;
  function recordRejection(reason) {
    rejections ??= {};
    rejections[reason] = (rejections[reason] ?? 0) + 1;
  }
  let sampleLength = 0, atlasLength = 0;
  for (const job of request.jobs) {
    const flight = solveFlight(job, request, recordRejection);
    if (!flight) continue;
    const { solved, deposition } = flight;
    const count = solved.samples.length;
    flights.push({ time: job.time, solved, deposition });
    sampleLength += count * flightStride;
    atlasLength += wakeLength(count) + (deposition ? trainLength(deposition.track.length) : 0);
  }
  const samples = new Float64Array(sampleLength);
  const atlas = new Float32Array(atlasLength);
  let sampleOffset = 0, atlasOffset = 0;
  const events = flights.map(({ time, solved, deposition }) => {
    const { dt, peak } = solved;
    const sampleCount = solved.samples.length;
    const heads = samples.subarray(sampleOffset, sampleOffset + sampleCount * flightStride);
    const wake = atlas.subarray(atlasOffset, atlasOffset + wakeLength(sampleCount));
    const { wakeEnds, envelope } = packFlight(solved, heads, wake);
    const meteor = { dt, peak, sampleCount, sampleOffset, atlasOffset, atlasLength: wake.length, wakeEnds, envelope };
    sampleOffset += heads.length;
    atlasOffset += wake.length;
    if (!deposition) return { time, meteor, train: null };

    const { persistent, track, end, duration } = deposition;
    const data = atlas.subarray(atlasOffset, atlasOffset + trainLength(track.length));
    const { emission } = compactTrain(deposition, data);
    const train = {
      persistent, end: Math.fround(end), duration,
      times: Float32Array.from(track, point => point.depositedAt),
      spanEnds: Float32Array.from(deposition.spanEnds),
      bounds: trainBounds(deposition), atlasOffset, atlasLength: data.length,
    };
    if (persistent) {
      train.emission = emission;
      train.residentAge = deposition.residentAge;
    }
    atlasOffset += data.length;
    return { time, meteor, train };
  });
  const result = { samples, atlas, events };
  if (rejections) result.rejections = rejections;
  return result;
}
