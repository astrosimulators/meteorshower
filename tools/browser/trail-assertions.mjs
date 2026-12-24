// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { columnLight, columnProfile } from '../train-optics-reference.mjs';
import { opticalPath, extinctionAt } from '../../site/sky/extinction.js';

export function checkTrails(frame) {
  assert(frame.ramp.every((value, i, ramp) => !i || value > ramp[i - 1]), JSON.stringify(frame.ramp));
  assert(frame.clear > frame.partial && frame.partial > 0 && frame.hidden === 0
    && frame.restored === frame.clear && frame.washedOut === 0, JSON.stringify(frame));
  assert(frame.moonlit > 0 && frame.moonlit < frame.clear && frame.moonset === frame.clear, JSON.stringify(frame));
  assert(frame.attenuatedWake > 0 && frame.attenuatedWake < frame.wake, JSON.stringify(frame));
  assert.deepEqual(frame.modes, [false, true, true, false]);
  assert.deepEqual(frame.tips.map(p => p.rate), [45, 36, 30, 45]);
  assert.deepEqual(frame.tips.at(-1), frame.tips[0]);
  for (const key of ['linear', 'display']) for (const tip of frame.tips) {
    const p = tip[key], first = frame.tips[0][key];
    assert(p.light > 0 && p.holes === 0, JSON.stringify(frame.tips));
    assert(Math.abs(p.end - first.end) <= 1 && p.start === first.start, JSON.stringify(frame.tips));
    assert(Math.abs(p.light / first.light - 1) < 0.05, JSON.stringify(frame.tips));
  }
  assert.deepEqual(frame.transfers, [true, true]);
  assert(frame.oxygen[0] > frame.oxygen[1] && frame.oxygen[1] > frame.oxygen[2], JSON.stringify(frame.oxygen));
  assert(frame.overlap[2] > Math.max(frame.overlap[0], frame.overlap[1]), JSON.stringify(frame.overlap));
  assert(frame.cooling[1] > frame.cooling[0] && frame.cooling[1] > frame.cooling[2] && frame.cooling[2] > 0,
    JSON.stringify(frame.cooling));
  assert(frame.metalState[0] > frame.metalState[1] && frame.metalState[1] > frame.metalState[2]
    && frame.metalState[2] > 0, JSON.stringify(frame.metalState));
  assert(frame.metal[0] > 0 && frame.metal.slice(1).every(light => light > 0 && light < frame.metal[0]),
    JSON.stringify(frame.metal));
  for (const [i, [early, late]] of frame.appearance.entries()) {
    assert(late > 0 && late < early * 0.5, JSON.stringify(frame.appearance));
    if (i) {
      const [prevEarly, prevLate] = frame.appearance[i - 1];
      assert(early > prevEarly && late > prevLate, JSON.stringify(frame.appearance));
    }
  }
  const [near, middle, far] = frame.column;
  assert(near > middle && middle > far && far > 0, JSON.stringify(frame.column));
  assert(frame.broad > 0 && frame.broad < frame.narrow && frame.narrow < 1, JSON.stringify(frame));
  const { flux } = frame;
  // The reference line and column have different units. Verify their sum
  // directly, then cancel the fixed geometric scale in the column curves.
  const channelLight = ({ recombination, continuum }, i = 0, altitude = 55) => {
    const loss = opticalPath(Math.sin(altitude * Math.PI / 180), extinctionAt(0));
    return columnLight(recombination, continuum, i, loss);
  };
  const source = { vapor: 0.025, ionYield: 1, initialSpread: 0.020, diffusion: 0.000012, loss: 128 / 255, oxidant: 128 / 255 };
  const expected = age => columnProfile(source, age - 0.005, 60);
  const last = expected(40);
  const scale = flux.side / channelLight(last);
  for (const { age, loss, rgb } of flux.colors) {
    const parcel = { ...source, loss, oxidant: loss };
    const light = columnProfile(parcel, age - 0.005, 60);
    for (const [i, flux] of rgb.entries())
      assert(Math.abs(flux / (scale * channelLight(light, i)) - 1) < 0.015, JSON.stringify({ age, loss, rgb }));
  }
  for (const { altitude, rgb } of flux.elevations) {
    // Spectral integration can put a primary through zero at very low
    // altitude. Bound rounding of the half-float sum in absolute units
    // there, and keep the relative bound for resolved channels.
    const peak = Math.max(...rgb.map(Math.abs));
    for (const [i, value] of rgb.entries()) {
      const target = scale * channelLight(last, i, altitude);
      assert(Math.abs(value - target) < Math.max(0.015 * Math.abs(target), peak / 1024),
        JSON.stringify({ altitude, rgb, i, target }));
    }
  }
  const [left, centre, right] = flux.wings;
  assert(Math.abs(centre.fraction - 0.5) < 0.005);
  assert(Math.abs(left.fraction - right.fraction) > 0.02, JSON.stringify(flux.wings));
  assert(Math.abs(left.fraction + right.fraction - 1) < 0.005);
  for (const wing of [left, right]) assert(Math.abs(wing.sum / centre.sum - 1) < 0.005);
  for (const sample of flux.lightCurve) {
    const { age, side, end, line, both, neutral } = sample;
    const light = expected(age);
    assert(Math.abs(both / (line + side) - 1) < 0.005, JSON.stringify(sample));
    assert(Math.abs(end / side - 1) < 0.015, JSON.stringify(sample));
    assert(Math.abs(side / (scale * channelLight(light)) - 1) < 0.015, JSON.stringify(sample));
    if (age >= 8) assert(Math.abs(neutral / (scale * channelLight({ ...light, recombination: 0 })) - 1) < 0.015, JSON.stringify(sample));
  }
  // Diffusion affects production as well as width. Factor that out to
  // check the kernel without assuming identical chemical emission.
  const diffuse = columnProfile({ ...source, diffusion: 0.0009 }, 39.995, 60);
  assert(diffuse.continuum > last.continuum);
  assert(Math.abs(flux.diffuse / (scale * channelLight(diffuse)) - 1) < 0.015,
    JSON.stringify(flux));
  assert(flux.mixed > flux.dense && flux.dense > flux.side, JSON.stringify(flux));
  for (const id of ['end', 'split', 'stretched'])
    assert(Math.abs(flux[id] / flux.side - 1) < 0.015, JSON.stringify(flux));
  assert(Math.abs(4 * flux.distant / flux.side - 1) < 0.015, JSON.stringify(flux));
  assert(flux.low > 0 && flux.low < flux.side / 2 && Math.abs(flux.low / flux.drifted - 1) < 0.01
    && Math.abs(flux.low / flux.transient - 1) < 0.01,
    JSON.stringify(flux));
  assert(frame.restoredCache, 'Restore geometry during zoom, then reuse the layer');
  const { unfiltered, mixedRaw, observed, zoomed, diffused, masked } = frame.columnColor;
  const y = rgb => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const saturation = rgb => (Math.max(...rgb) - Math.min(...rgb)) / y(rgb);
  const columnDetail = JSON.stringify(frame.columnColor);
  assert(Math.abs(y(observed) / y(unfiltered) - 1) < 0.003, columnDetail);
  assert(Math.abs(saturation(observed) - saturation(zoomed)) < 0.004, columnDetail);
  assert(saturation(unfiltered) > saturation(observed) && saturation(observed) > saturation(masked)
    && saturation(observed) / saturation(unfiltered) > saturation(diffused) / saturation(mixedRaw), columnDetail);
  assert(Math.abs(y(diffused) / y(mixedRaw) - 1) < 0.003, columnDetail);
  const cache = frame.cacheSky;
  assert(cache.dim > 0 && cache.dim < cache.glare && cache.glare < cache.dark
    && cache.recovered && cache.edges, JSON.stringify(cache));
  assert(Math.abs(2 * cache.halfway / (cache.initial + cache.dark) - 1) < 0.1, JSON.stringify(cache));
  assert(frame.wake > 0 && frame.sameWake && frame.sameEmission, JSON.stringify(frame));
  // Allow for independent rounding of both 8-bit measurements.
  assert(frame.single > 0 && Math.abs(frame.double / frame.single - 2) < 0.12, JSON.stringify(frame));
  assert(frame.last - frame.first > 230 && frame.beginning < frame.middle * 0.65 && frame.ending < frame.middle * 0.65, JSON.stringify(frame));
  assert(frame.fresh > frame.fading && frame.fading > 0 && frame.expired === 0 && frame.error === 0, JSON.stringify(frame));
  const wakeLight = frame.wakePan[1][1];
  assert(wakeLight > 0);
  assert.deepEqual(frame.wakePan, [[false, 0], [true, wakeLight], [false, 0], [true, wakeLight]]);
  assert(frame.longWake.every(light => light > 0), JSON.stringify(frame));
  assert(frame.train > 0 && frame.sameTrain && frame.cached > 0, JSON.stringify(frame));
  assert(frame.recovered && frame.localResponse.every(({ dark, lit, isolated }) =>
    isolated && dark > 0 && lit >= 0 && lit < dark * 0.75), JSON.stringify(frame));
  const [square, portrait, landscape, edge] = frame.widths;
  assert(square > 0 && Math.abs(portrait - square) < 0.02 && Math.abs(landscape - square) < 0.02
    && edge > landscape * 1.05, JSON.stringify(frame));
}
