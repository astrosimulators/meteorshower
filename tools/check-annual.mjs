// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { annualCrossing, annualMarker, firstYear, isAnnual, lastYear, upcomingYear } from '../site/showers/annual.js';
import { createShowerState } from '../site/showers/shower-state.js';
import { makeShowerLink, makeViewLink, readDestination, readViewLink } from '../site/ui/view-link.js';
import { defaultViewLayers, defaultViewSelects } from '../site/view-settings.js';
import { minute, radiantDirection, solarLongitude } from '../site/sky/observing.js';
import { direction, radians } from '../site/math.js';

const state = createShowerState();
const day = 1440 * minute;
// Pattern describes the full return. Close pairs can share a viewing
// window, and a pair of map targets can belong to a more complex year.
const doublePeaks = {
  quadrantids: [2016, 2020, 2025],
  perseids: [1991, 1992, 1993, 1994, 1995, 1996, 2004, 2018, 2021, 2024],
};
const strongPeaks = [1992, 1995, 2009, 2014, 2019];
const ids = ['quadrantids', 'perseids', 'geminids'];
assert.deepEqual(Object.keys(state.presets).filter(isAnnual), ids);
for (const id of ids) {
  let prior;
  for (let year = firstYear; year <= lastYear; year++) {
    const peak = annualCrossing(id, year);
    assert.equal(new Date(peak).getUTCFullYear(), year);
    if (prior) assert(Math.abs((peak - prior) / day - 365.256) < 0.05);
    prior = peak;
    state.select(id, {}, { year });
    assert(!state.modified && !state.changed);
    const { ra, dec, speed, speedCeiling, zhr } = state.current;
    assert.equal(state.activity.type, 'annual');
    const { peaks, peak: strongest, samples } = state.activity;
    const last = peaks.at(-1);
    assert.equal(upcomingYear(id, last + day), year);
    assert.equal(upcomingYear(id, last + day + 1), Math.min(lastYear, year + 1));
    assert(peaks.length >= 1 && peaks.length <= 3 && peaks.includes(strongest));
    assert(peaks.every((time, i) => !i || time > peaks[i - 1]));
    if (state.current.annual.kind === 'annual') {
      assert.deepEqual(peaks, [peak]);
      assert.equal(zhr, state.presets[id].zhr);
    }
    assert.equal(state.current.epoch, peak);
    const { kind, features, pattern } = state.current.annual;
    assert(['annual', 'trend', 'projection', 'observed', 'outburst', 'forecast', 'possible'].includes(kind));
    assert.equal(state.current.forecast, ['forecast', 'possible'].includes(kind));
    const strong = id === 'quadrantids' && strongPeaks.includes(year);
    assert.equal(pattern, doublePeaks[id]?.includes(year) ? 'double' : strong ? 'strong' : undefined);
    if (pattern) assert(kind === 'observed' || kind === 'outburst');
    const marker = kind === 'outburst' ? kind : pattern ?? null;
    assert.equal(annualMarker(id, year), state.current.forecast ? 'forecast' : marker);
    for (const feature of features) {
      assert(Number.isFinite(feature.time));
      if (feature.factor !== undefined) {
        assert(feature.factor > 1 && feature.total === undefined);
        assert(peaks.includes(feature.time));
      } else assert(feature.total > 0);
      if (feature.points) {
        const points = feature.points;
        assert.equal(points[0][1], null);
        assert.equal(points.at(-1)[1], null);
        for (let i = 1; i < points.length; i++) assert(points[i][0] > points[i - 1][0]);
      } else {
        assert(['exponential', 'lorentzian', 'gaussian'].includes(feature.shape));
        assert(feature.rise > 0 && feature.fall > 0);
      }
    }
    assert(Number.isInteger(zhr) && zhr > 0);
    for (const time of samples) {
      assert.equal(new Date(time).getUTCFullYear(), year);
      assert(Math.abs(state.rateAt(time + 1) - state.rateAt(time - 1)) < 0.001, 'Discontinuous activity at a join');
    }
    for (let time = peaks[0] - day; time <= last + day; time += minute) {
      const value = state.rateAt(time);
      assert(value >= 0 && value <= zhr);
    }
    assert.deepEqual(radiantDirection(state.current, peak), direction(ra * radians, dec * radians));
    assert(speed <= speedCeiling);
    assert.equal(state.rateAt(strongest), zhr);
    for (const offset of [-day, day]) assert(state.rateAt(strongest + offset) < zhr);
    const selection = { shower: id, year };
    const url = makeShowerLink('https://example.org/', { ...selection, parameters: { zhr: 90 } });
    assert.deepEqual(readDestination(url.hash, state.presets), { ...selection, hash: url.hash });
    for (const time of peaks) {
      const view = {
        ...selection, utc: new Date(time), parameters: state.parameters, running: false,
        location: { latitude: 36, longitude: -90, elevation: 0 },
        camera: { az: 80, alt: 50, fov: 120, roll: 0 },
        layers: defaultViewLayers, selects: defaultViewSelects,
      };
      const link = makeViewLink(url.href, view, state.presets);
      assert.deepEqual(readViewLink(link.hash, state.presets), view);
      assert.doesNotMatch(link.hash, /[&?](peak|timing)=/);
    }
  }
}
// Both crests must rise above an intervening valley on the live curve.
// Small changes in the tabulated rate within a crest are not separate events.
for (const [id, years] of Object.entries(doublePeaks)) {
  for (const year of years) {
    state.select(id, {}, { year });
    const { center, features } = state.current.annual;
    const other = features.find(feature => feature.time !== center);
    const [start, end] = [center, other.time].sort((a, b) => a - b);
    let valley = Infinity;
    for (let time = start + minute; time < end; time += minute) valley = Math.min(valley, state.rateAt(time));
    assert(valley < Math.min(state.rateAt(start), state.rateAt(end)), id + ' ' + year);
  }
}

// Independent adopted totals. For each window check the same scaling the
// live simulation and chart consume, including zero and reset.
for (const [id, stamp, rate] of [
  ['perseids', '1991-08-12T15:29', 284], ['perseids', '1992-08-11T20:00', 220],
  ['perseids', '1993-08-12T03:24', 264], ['perseids', '1994-08-12T10:58', 238],
  ['perseids', '1995-08-12T18:25', 160], ['perseids', '1996-08-12T00:37', 162],
  ['perseids', '2004-08-11T20:56', 187], ['perseids', '2009-08-12T08:06', 120],
  ['perseids', '2009-08-13T06:09', 180], ['perseids', '2016-08-11T23:17', 320],
  ['perseids', '2016-08-11T23:46', 130], ['perseids', '2016-08-12T02:15', 175],
  ['perseids', '2018-08-14T00:14', 86], ['perseids', '2021-08-14T08:12', 172],
  ['perseids', '2024-08-13T07:30', 90], ['perseids', '2027-08-13T09:26', 120],
  ['perseids', '2028-08-12T05:30', 275], ['perseids', '2028-08-12T15:44', 120],
  ['quadrantids', '2008-01-04T02:00', 60], ['quadrantids', '2008-01-04T09:00', 80],
  ['quadrantids', '2009-01-03T05:30', 105], ['quadrantids', '2009-01-03T10:00', 145],
  ['quadrantids', '2009-01-03T13:00', 140], ['quadrantids', '2009-01-03T17:30', 110],
  ['quadrantids', '2014-01-03T17:00', 135], ['quadrantids', '2014-01-03T19:00', 150],
  ['quadrantids', '2014-01-03T21:00', 135], ['quadrantids', '2016-01-04T08:30', 110],
  ['quadrantids', '2017-01-03T10:00', 80], ['quadrantids', '2017-01-03T22:30', 60],
  ['quadrantids', '2017-01-04T01:00', 25], ['quadrantids', '2019-01-04T02:05', 120],
  ['quadrantids', '2019-01-04T02:35', 110], ['quadrantids', '2019-01-04T04:50', 86],
  ['quadrantids', '2020-01-04T02:00', 41 * 80 / 48], ['quadrantids', '2020-01-04T05:00', 71],
  ['quadrantids', '2021-01-03T12:00', 96], ['quadrantids', '2022-01-03T21:33', 44],
  ['quadrantids', '2023-01-04T03:30', 45], ['quadrantids', '2025-01-03T11:33', 65],
  ['quadrantids', '2025-01-03T20:30', 50], ['geminids', '2018-12-13T02:30', 70],
  ['geminids', '2018-12-13T04:30', 38], ['geminids', '2018-12-13T07:45', 75],
]) {
  const time = Date.parse(stamp + 'Z');
  state.select(id, {}, { year: new Date(time).getUTCFullYear() });
  const total = state.rateAt(time);
  assert(Math.abs(total - rate) < 0.01, stamp + ' ' + total);
  state.edit('zhr', state.reference.zhr * 2);
  assert.equal(state.rateAt(time), total * 2);
  state.edit('zhr', 0);
  assert.equal(state.rateAt(time), 0);
  state.reset();
  assert.equal(state.rateAt(time), total);
}
// Check the width of the additional flux above the seasonal component.
// The adopted duration and total are independent of the forecast time range.
state.select('perseids', {}, { year: 2028 });
const forecast = state.activity;
assert.notEqual(state.current.epoch, forecast.peak);
const crossing = solarLongitude(annualCrossing('perseids', 2028));
const predictedExcess = minutes => {
  const time = forecast.peak + minutes * minute;
  const before = crossing - solarLongitude(time);
  const baseline = 120 * (70 * 10 ** (-0.35 * before) + 23 * 10 ** (-0.05 * before)) / 93;
  return state.rateAt(time) - baseline;
};
for (const side of [-1, 1]) {
  assert(Math.abs(predictedExcess(side * 27.5) / predictedExcess(0) - 0.5) < 1e-10);
}

// Only catalogued crests become targets. Sampling a broad core alone
// never adds extra peaks.
const quadrantidRates = {
  1992: 145, 1995: 140, 2008: 80, 2009: 145, 2014: 150, 2016: 110, 2017: 80,
  2019: 120, 2020: 71, 2021: 96, 2022: 44, 2023: 45, 2025: 65,
};
for (let year = firstYear; year <= lastYear; year++) {
  state.select('quadrantids', {}, { year });
  const { epoch, zhr, r, speed } = state.current;
  const { kind, peak, peaks } = state.activity;
  assert.equal(zhr, quadrantidRates[year] ?? 80);
  assert.equal(r, 2.1);
  assert.equal(speed, 41);
  assert.equal(peaks.length, [2016, 2020, 2025].includes(year) ? 2 : 1);
  assert(peaks.includes(peak));
  if (!quadrantidRates[year]) {
    assert.equal(kind, 'annual');
    assert.equal(peak, epoch);
  } else {
    // Away from a covered interval the broad component keeps its amplitude.
    for (const side of [-1, 1]) {
      const time = peak + side * day;
      const delta = Math.abs(solarLongitude(time) - solarLongitude(peak));
      const broad = 80 * 20 / 130;
      const expected = (zhr - broad) * 10 ** (-2.5 * delta) + broad * 10 ** (-(side < 0 ? 0.37 : 0.45) * delta);
      assert(Math.abs(state.rateAt(time) - expected) < 1e-10);
    }
  }
}

// Subtract the independently interpolated local profile at each instant.
// Half height refers to excess, never to the entire rising branch.
for (const [year, clock, factor, surrounding] of [
  [2016, '01:27', 1.5, minutes => minutes <= 3 ? 44 + (minutes - 3) * 9 / 120 : 44 + (minutes - 3) * 10 / 180],
  [2020, '02:00', 80 / 48, minutes => 41 + minutes * (minutes <= 0 ? 5 / 120 : 11 / 60)],
]) {
  state.select('quadrantids', {}, { year });
  const time = Date.parse(year + '-01-04T' + clock + 'Z');
  assert(state.activity.samples.includes(time));
  const excess = offset => state.rateAt(time + offset * minute) - surrounding(offset);
  assert(Math.abs(excess(0) - (factor - 1) * surrounding(0)) < 1e-10);
  for (const side of [-1, 1]) {
    assert(Math.abs(excess(side * 15) / excess(0) - 0.5) < 1e-10);
    assert(state.rateAt(time + side * 15 * minute) < state.rateAt(time));
  }
}

// Historical slope, individual return, calendar anchor and projections.
// The 2027 increase rounds away. A long-term trend never marks an outburst.
for (const [year, zhr, kind] of [
  [1900, 95, 'trend'], [1985, 95, 'trend'], [2000, 121, 'trend'], [2016, 150, 'annual'],
  [2018, 130, 'observed'], [2026, 150, 'annual'], [2027, 150, 'projection'],
  [2028, 151, 'projection'], [2050, 157, 'projection'], [2075, 165, 'projection'],
  [2099, 172, 'projection'], [2100, 173, 'projection'],
]) {
  state.select('geminids', {}, { year });
  assert.equal(state.current.zhr, zhr);
  assert.equal(state.activity.kind, kind);
}
let previousPeak = 150;
for (let year = 2027; year <= lastYear; year++) {
  state.select('geminids', {}, { year });
  const { zhr, r, speed, epoch } = state.current;
  assert(zhr >= previousPeak && zhr <= previousPeak + 1);
  previousPeak = zhr;
  assert.equal(annualMarker('geminids', year), null);
  assert.deepEqual(state.activity.peaks, [epoch]);
  assert.equal(r, 2.6);
  assert.equal(speed, 35);
  // Both components must scale once, with unchanged rise and fall slopes.
  for (const [hours, core, background] of [[-6, 0.59, 0.09], [6, 0.81, 0.31]]) {
    const time = epoch + hours * 60 * minute;
    const delta = Math.abs(solarLongitude(time) - solarLongitude(epoch));
    const fraction = (74 * 10 ** (-core * delta) + 18 * 10 ** (-background * delta)) / 92;
    assert(Math.abs(state.rateAt(time) - zhr * fraction) < 1e-10);
  }
}
state.select('geminids', { zhr: 150 }, { year: 2100 });
assert(state.modified);
assert.equal(state.rateAt(state.activity.peak), 150);
state.edit('zhr', 0);
assert.equal(state.rateAt(state.activity.peak), 0);
state.reset();
assert.equal(state.rateAt(state.activity.peak), 173);
assert(!state.modified);

assert.equal(upcomingYear('perseids', Date.UTC(2021, 7, 14, 8)), 2021);
assert.equal(upcomingYear('perseids', Date.UTC(2028, 7, 13, 10)), 2028);
assert.equal(upcomingYear('quadrantids', Date.UTC(2027, 0, 15)), 2028);
assert.equal(upcomingYear('quadrantids', Date.UTC(2026, 11, 31)), 2027);
assert.equal(upcomingYear('perseids', Date.UTC(2026, 0, 4)), 2026);
assert.equal(upcomingYear('geminids', Date.UTC(2026, 7, 15)), 2026);
for (const year of [1899, 2101, 2000.5, '2026', NaN]) {
  assert.throws(() => state.select('perseids', {}, { year }), RangeError);
}
assert.throws(() => state.select('leonids-2001', {}, { year: 2027 }), RangeError);
for (const hash of ['perseids&year=2026&year=2027', 'geminids&year=2101', 'quadrantids&year=1899',
  'perseids&year=', 'perseids&year=2026.0', 'leonids-2001&year=2001', 'custom&year=2027']) {
  assert.deepEqual(readDestination('#shower=' + hash, state.presets), { invalid: true });
}
assert.equal(readDestination('#reading-the-sky', state.presets), null);
assert.deepEqual(readDestination('#shower=perseids', state.presets), { shower: 'perseids', hash: '#shower=perseids' });
assert.deepEqual(readDestination('#shower=perseids&utc=broken', state.presets), { invalid: true });
assert.deepEqual(readDestination('#shower=perseids' + '&'.repeat(2048), state.presets), { invalid: true });

// Published UT maxima, in shower order. See docs/shower-audit.md for the
// calendar pages. Preserve differences from the rounded reference rather
// than using the verification data as replacements in the generated table.
const calendars = [
  [2023, '01-04T03:40', '08-13T07:00/14:00', '12-14T19:00'],
  [2024, '01-04T09:00', '08-12T13:00/16:00', '12-14T01:00'],
  [2025, '01-03T15:00', '08-12T20:00', '12-14T08:00'], // NAOJ Perseids 05:00 JST on Aug 13
  [2026, '01-03T21:00', '08-13T02:00/04:00', '12-14T14:00'],
  [2027, '01-04T03:25', '08-13T08:00/10:00', '12-14T20:00'],
];
for (const [year, ...references] of calendars) {
  const offsets = references.map((reference, i) => {
    const [start, end] = reference.split('/');
    const peak = annualCrossing(ids[i], year);
    const delta = (peak - Date.parse(year + '-' + start + 'Z')) / minute;
    if (end) {
      assert(delta >= 0 && peak <= Date.parse(year + '-' + start.slice(0, 6) + end + 'Z'));
      return 'in window';
    }
    if (year === 2023 && i === 0) assert.equal(delta, -48);
    else if (year === 2025 && i === 1) assert.equal(delta, 67);
    else assert(Math.abs(delta) <= (i === 0 && year !== 2026 ? 5 : 30), year + ' ' + ids[i]);
    return delta + ' min';
  });
  console.log('Annual peak checks (QUA, PER, GEM)', year, offsets.join(', '));
}
