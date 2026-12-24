// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { direction, radians } from '../site/math.js';
import { minute, radiantDirection, solarLongitude } from '../site/sky/observing.js';
import { showerGroups } from '../site/showers/presets.js';
import { compileProfile, pulse, season, series } from '../site/showers/activity-profile.js';
import { stormRecords } from '../site/showers/storm-records.js';
import { showerActivity } from '../site/showers/shower-activity.js';
import { createShowerState, validParameter } from '../site/showers/shower-state.js';
import { isAnnual } from '../site/showers/annual.js';
import { formatActivityZhr, formatEquatorialRadiant, formatHorizontalRadiant } from '../site/ui/planning-format.js';

const english = en => en;
const chinese = (_en, zh) => zh;
assert.equal(formatEquatorialRadiant({ ra: 359.99, dec: -0.01 }, english), 'RA 0.0° · Dec 0.0°');
assert.equal(formatEquatorialRadiant({ ra: 153.67, dec: 22.08 }, chinese), '赤经 153.7° · 赤纬 +22.1°');
assert.equal(formatEquatorialRadiant({ ra: 0, dec: -90 }, english), 'RA 0.0° · Dec −90.0°');
const horizontal = (az, alt, local) => formatHorizontalRadiant(direction(az * radians, alt * radians), local);
for (const [index, name] of ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].entries()) {
  assert.equal(horizontal(index * 45, 21, english), `Alt 21° · Az ${index * 45}° ${name}`);
}
assert.equal(horizontal(359.9, -0.01, english), 'Alt 0° · Az 0° N');
assert.equal(horizontal(225, -35, chinese), '高度 −35° · 方位 225° 西南');
assert.equal(horizontal(180, 90, english), 'Alt 90° · Az —');
assert.equal(horizontal(90, -90, chinese), '高度 −90° · 方位 —');

const hour = 60 * minute;
const driftingRadiant = { ra: 359.7, dec: 33, epoch: Date.parse('2026-12-14T14:00Z'), radiantDrift: [1, 0.1] };
const driftPeak = driftingRadiant.epoch;
assert.deepEqual(radiantDirection(driftingRadiant, driftPeak), direction(359.7 * radians, 33 * radians));
const nextDay = radiantDirection(driftingRadiant, driftPeak + 24 * hour);
// Independent one-day differences from Astropy get_sun with a common
// geocentric true ecliptic frame for each pair. Include the 360° crossing.
for (const [date, expected] of [
  ['1799-11-12T08:24Z', 1.00748], ['2026-03-20T00:00Z', 0.99406],
  ['2026-08-13T03:00Z', 0.96053],
  ['2026-12-14T14:00Z', 1.01725], ['2027-01-04T03:25Z', 1.01950],
]) {
  const time = Date.parse(date);
  const drift = solarLongitude(time + 24 * hour) - solarLongitude(time);
  assert(Math.abs(drift - expected) < 0.001, date);
}
assert(Math.abs(Math.atan2(nextDay[1], nextDay[0]) / radians - 0.71725) < 0.001,
  'The radiant drifts with date and wraps smoothly across zero right ascension');
assert(Math.abs(Math.asin(nextDay[2]) / radians - 33.101725) < 0.0001);

const credits = ['credits.html', 'credits.zh-CN.html'].map(page =>
  readFileSync(new URL('../site/' + page, import.meta.url), 'utf8'));
const entries = showerGroups.flatMap(group => Object.entries(group.presets));
const presets = Object.fromEntries(entries);
assert.equal(Object.keys(presets).length, entries.length, 'Shower identifiers must be unique');
const state = createShowerState();
assert.deepEqual(Object.keys(stormRecords).sort(), Object.keys(presets).filter(id => !isAnnual(id)).sort());

// A seasonal contribution, a measured dip, and two overlapping TOTALS.
// Changing input order must preserve the fit, including the rate between peaks.
const measured = series(0, [[-40, null], [-30, 4], [-20, null]]);
const left = pulse(0, 120, 10);
const right = pulse(20 * minute, 90, 10);
for (const features of [[left, right, measured], [measured, right, left]]) {
  const { rate } = compileProfile({ seasons: [season(0, [[10, 0, 0]])], features });
  assert(Math.abs(rate(0) - 120) < 1e-8);
  assert(Math.abs(rate(20 * minute) - 90) < 1e-8);
  assert(Math.abs(rate(10 * minute) - 86) < 1e-8);
}
const observations = compileProfile({ seasons: [season(0, [[10, 0, 0]])], features: [measured] });
assert.equal(observations.rate(-30 * minute), 4);
assert.equal(observations.rate(-35 * minute), 7);
assert.equal(observations.rate(-45 * minute), 10);
for (const language of ['en', 'zh-CN']) {
  assert.equal(formatActivityZhr(0, true, language), '0');
  assert.equal(formatActivityZhr(0.0001, true, language), '<0.1');
  assert.equal(formatActivityZhr(0.09999, true, language), '<0.1');
  assert.equal(formatActivityZhr(0.1, true, language), '≈0.1');
}
// Cross-check the two-body solution against central differences of the
// JPL Table 2a positions at peak ±0.01 day, to 0.01 km/s.
const speedBounds = {
  quadrantids: 47.57, perseids: 60.82, geminids: 46.93,
  'andromedids-1872': 23.21, 'andromedids-1885': 23.39,
  'draconids-1933': 27.58, 'draconids-1946': 27.31, 'draconids-2098': 27.67,
};
for (const [id, preset] of Object.entries(presets)) {
  assert.equal(preset.stream, id.split('-')[0], id);
  const context = isAnnual(id) ? { year: id === 'quadrantids' ? 2027 : 2026 } : undefined;
  state.select(id, { zhr: 1500, r: 1.5 }, context);
  assert(state.activity.peaks.length <= 3, id + ' needs another map color and chart target');
  const { limits, speedCeiling } = state.reference;
  const expectedSpeed = preset.stream === 'leonids' ? 72 : speedBounds[id];
  assert(Math.abs(speedCeiling - expectedSpeed) < 0.01, id);
  assert(preset.speed >= 11 && preset.speed <= speedCeiling, id);
  assert.deepEqual(state.parameters, { zhr: 1500, r: 1.5 });
  assert.throws(() => state.edit('speed', 20), RangeError);
  assert.throws(() => state.select(id, { speed: 23.5 }), RangeError);
  assert.throws(() => state.select(id, { r: 1 }), RangeError);
  assert.equal(state.current.speed, preset.speed);
  assert.equal(state.current.stream, preset.stream, id);
  assert(preset.ra >= 0 && preset.ra < 360 && Math.abs(preset.dec) <= 90, id);
  const profile = state.activity;
  for (const document of credits) {
    assert(document.includes('id="' + preset.source + '"'), id);
    assert(document.includes('id="' + preset.source + '-activity"'), id);
  }
  for (const [key, { min, max }] of Object.entries(limits)) {
    for (const value of [preset[key], min, max]) assert(validParameter(state.reference, key, value), id + ' ' + key);
    for (const value of [min - 0.01, max + 0.01, NaN]) assert(!validParameter(state.reference, key, value), id);
  }
  if (profile.type !== 'annual') {
    assert(preset.zhr > 1000, id);
    const model = stormRecords[id].profile(preset.epoch, preset.zhr);
    for (const { points } of model.features) {
      if (!points) continue;
      for (let i = 1; i < points.length; i++) assert(points[i][0] > points[i - 1][0], id);
    }
    for (const time of [...profile.peaks, ...profile.samples]) {
      const at = t => profile.at(t, preset.zhr);
      // Extrapolate from each side to allow steep slopes and sharp crests.
      for (const step of [-1, 1]) {
        const limit = 2 * at(time + step) - at(time + 2 * step);
        assert(Math.abs(limit - at(time)) < 1e-4, id + ' discontinuous join');
      }
      assert.equal(profile.at(time, 0), 0);
      assert.equal(profile.at(time, 2 * preset.zhr), 2 * at(time));
    }
    for (const sign of [-1, 1]) {
      const wing = profile.at(profile.peak + sign * 12 * hour, preset.zhr);
      assert(wing > 0, id);
      assert(profile.at(profile.peak + sign * 7 * 24 * hour, preset.zhr) < wing, id);
    }
    const { latitude, longitude, elevation } = preset.observer;
    assert([latitude, longitude, elevation].every(Number.isFinite), id);
    assert(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && elevation >= 0, id);
  }
  assert.equal(profile.at(profile.peak, preset.zhr), preset.zhr, id);
  for (let m = -24 * 60; m <= 24 * 60; m++) {
    const sample = profile.at(profile.peak + m * minute, preset.zhr);
    assert(sample >= 0 && sample <= preset.zhr, id + ' at minute ' + m);
  }
  const away = profile.peak + 4 * hour;
  const rate = profile.at(away, preset.zhr);
  assert(rate >= 0 && rate < preset.zhr, id);
  assert.equal(profile.at(away, preset.zhr * 2), rate * 2, id);
  assert.equal(profile.at(away, 0), 0, id);
}
for (const [id, duration] of Object.entries({
  'leonids-1799': 4.8, 'leonids-1832': 9.6, 'leonids-1833': 5,
})) {
  const preset = presets[id];
  const profile = showerActivity(id, preset);
  for (const sign of [-1, 1]) {
    const edge = profile.peak + sign * duration * hour / 2;
    assert(Math.abs(profile.at(edge, preset.zhr) - 100) < 1e-8, id);
    assert(Math.abs(profile.at(edge, preset.zhr * 2) - 200) < 1e-8, id);
  }
}
for (const [id, peak, rate, population] of [
  ['andromedids-1872', Date.UTC(1872, 10, 27, 20, 40), 7400, 3.6],
  ['andromedids-1885', Date.UTC(1885, 10, 27, 19, 49), 6400, 3.6],
  ['draconids-1933', Date.UTC(1933, 9, 9, 20, 3), 10_000, 3.6],
  ['draconids-1946', Date.UTC(1946, 9, 10, 3, 45), 12_000, 3.2],
  ['leonids-1966', Date.UTC(1966, 10, 17, 11, 54), 90_000, 2.5],
]) {
  const preset = presets[id];
  assert.equal(showerActivity(id, preset).peak, peak, id);
  assert.equal(preset.zhr, rate, id);
  assert.equal(preset.r, population, id);
}
// Hours in the activity model come from the observed solar-longitude
// widths. These half widths (minutes) use the independent ephemeris above.
for (const [id, halfWidth] of Object.entries({
  'leonids-1866': 28.599, 'leonids-1867': 37.027, 'andromedids-1872': 40.726,
  'draconids-1933': 18.273, 'draconids-1946': 25.806,
})) {
  const { zhr } = presets[id];
  const profile = showerActivity(id, presets[id]);
  const fraction = profile.at(profile.peak + halfWidth * minute, zhr) / zhr;
  assert(Math.abs(fraction - 0.5) < 0.001, id);
}
const andromedids1885 = showerActivity('andromedids-1885', presets['andromedids-1885']);
assert(andromedids1885.at(andromedids1885.peak - 10 * hour, 6400)
  > andromedids1885.at(andromedids1885.peak + 10 * hour, 6400));
const storm1966 = showerActivity('leonids-1966', presets['leonids-1966']);
const peakShoulder1966 = storm1966.at(storm1966.peak + 18.493 * minute, 90_000);
assert(Math.abs(peakShoulder1966 - 45_000) < 1500);
assert(storm1966.at(storm1966.peak - 75 * minute, 90_000) < 510);
assert(storm1966.at(storm1966.peak + 60 * minute, 90_000) < 610);
assert(storm1966.at(storm1966.peak - 4 * hour, 90_000) < 25);
const storm1999 = showerActivity('leonids-1999', presets['leonids-1999']);
const secondary1999 = Date.UTC(1999, 10, 18, 16);
assert(Math.abs(storm1999.at(storm1999.peak + 25.7 * minute, 3700) - 1850) < 20);
assert(Math.abs(storm1999.at(secondary1999, 3700) - 180) < 10);
assert(storm1999.at(secondary1999 - 4 * hour, 3700) < 95);
assert(storm1999.at(secondary1999 + 4 * hour, 3700) < 95);
assert.deepEqual([presets['leonids-2001'].ra, presets['leonids-2001'].dec], [154.39, 21.45],
  'Use the photographic radiant at the storm, before normalization to another solar longitude');
const storm2001 = showerActivity('leonids-2001', presets['leonids-2001']);
assert.deepEqual(storm2001.peaks, [Date.UTC(2001, 10, 18, 10, 39), Date.UTC(2001, 10, 18, 18, 16)]);
assert(Math.abs(storm2001.at(storm2001.peaks[0], 3430) - 1620) < 1e-8);
assert(Math.abs(storm2001.at(Date.UTC(2001, 10, 18, 11, 3), 3430) - 1610) < 1e-8);
assert(storm2001.at(Date.UTC(2001, 10, 18, 10, 51), 3430) < 1450);
assert(storm2001.at(storm2001.peak - 2 * hour, 3430) < 650);
assert(storm2001.at(storm2001.peak + 2 * hour, 3430) < 1000);
const storm2002 = showerActivity('leonids-2002', presets['leonids-2002']);
assert.deepEqual(storm2002.peaks, [Date.UTC(2002, 10, 19, 4, 10), Date.UTC(2002, 10, 19, 10, 46)]);
assert.equal(storm2002.at(storm2002.peaks[0], 2940), 2510);
const lull2002 = storm2002.at(Date.UTC(2002, 10, 19, 7), 2940);
assert(lull2002 > 100 && lull2002 < 250);
const forecast2033 = showerActivity('leonids-2033', presets['leonids-2033']);
assert.equal(forecast2033.type, 'forecast');
assert(Math.abs(forecast2033.at(forecast2033.peak + 162 * minute, 1400) - 700) < 20);
const forecast2034 = showerActivity('leonids-2034', presets['leonids-2034']);
assert.deepEqual(forecast2034.peaks, [Date.UTC(2034, 10, 18, 3, 30), Date.UTC(2034, 10, 18, 23, 45)]);
assert(Math.abs(forecast2034.at(forecast2034.peaks[1], 1400) - 1200) < 20);
const alternative2034 = showerActivity('leonids-2034-nov19', presets['leonids-2034-nov19']);
assert.deepEqual(alternative2034.peaks, [
  Date.UTC(2034, 10, 18, 22, 43), Date.UTC(2034, 10, 19, 4, 39), Date.UTC(2034, 10, 19, 5, 46)]);
assert(Math.abs(alternative2034.at(Date.UTC(2034, 10, 18, 22, 43), 1500) - 1050) < 25);
assert(Math.abs(alternative2034.at(Date.UTC(2034, 10, 19, 4, 39), 1500) - 1350) < 25);
const forecast2094 = showerActivity('leonids-2094', presets['leonids-2094']);
assert.equal(forecast2094.peaks.length, 3);
assert.equal(forecast2094.type, 'estimated');
assert.equal(forecast2094.peak, Date.UTC(2094, 10, 20, 11, 43));
assert.equal(forecast2094.at(Date.UTC(2094, 10, 20, 0, 47), 1350), 850);
assert.equal(presets['draconids-2098'].speed, 23.5, 'Use entry speed rather than geocentric velocity');
const forecast2098 = showerActivity('draconids-2098', presets['draconids-2098']);
assert(Math.abs(forecast2098.at(Date.UTC(2098, 9, 5, 7, 17), 1750) - 500) < 1);
assert(Math.abs(forecast2098.at(Date.UTC(2098, 9, 5, 15, 20), 1750) - 150) < 1);
// Check levels well outside the storm cores, including sparse observations,
// estimated shoulders, and the case with no evidence for a broad component.
for (const [id, hours, low, high] of [
  ['leonids-1799', 6, 14, 15], ['leonids-1833', -6, 10, 13],
  ['leonids-1866', 6, 35, 50], ['leonids-1867', -6, 20, 30],
  ['andromedids-1872', 12, 0, 0.05], ['andromedids-1885', -12, 65, 75],
  ['draconids-1933', 6, 1, 4], ['draconids-1946', -6, 1, 4],
  ['leonids-1966', 3, 35, 55], ['leonids-1966', 6, 20, 40],
  ['leonids-1999', -12, 15, 20], ['leonids-2033', 12, 15, 20],
  ['leonids-2094', -6, 20, 30], ['draconids-2098', -6, 1, 4],
]) {
  state.select(id);
  const t = state.activity.peak + hours * hour;
  const actual = state.rateAt(t);
  assert(actual > low && actual < high, id + ' wing ' + actual);
  state.edit('zhr', 0);
  assert.equal(state.rateAt(t), 0);
  state.reset();
  assert.equal(state.rateAt(t), actual);
}
for (const [profile, stamp, zhr] of [
  [storm1999, '1999-11-18T16:00Z', 180],
  [storm2001, '2001-11-19T06:00Z', 70],
  [storm2002, '2002-11-17T03:00Z', 6],
  [storm2002, '2002-11-19T22:00Z', 123],
  [storm2002, '2002-11-20T05:00Z', 10],
  [forecast2034, '2034-11-18T23:45Z', 1200],
  [forecast2094, '2094-11-20T07:07Z', 125],
  [forecast2098, '2098-10-05T07:17Z', 500],
  [forecast2098, '2098-10-05T15:20Z', 150],
]) {
  const preset = Object.values(presets).find(item => item.epoch === profile.peak);
  assert(Math.abs(profile.at(Date.parse(stamp), preset.zhr) - zhr) < 1e-7, stamp);
}
for (const stamp of ['2034-11-16T12:00Z', '2034-11-20T12:00Z']) {
  const time = Date.parse(stamp);
  const standard = forecast2034.at(time, 1400);
  assert(standard > 0 && Math.abs(standard - alternative2034.at(time, 1500)) < 1e-7);
}
// Check the full custom speed envelope over season, celestial longitude
// and declination, including the poles and both calendar extremes.
const custom = createShowerState();
custom.select('perseids', {}, null);
assert.throws(() => custom.reconfigure({ ra: 0, dec: 0 }, new Date()), RangeError);
const context = { radiant: { ra: 0, dec: -90 }, utc: new Date('2026-08-12T00:00:00Z') };
custom.select('custom', { zhr: 0, speed: 11 }, context);
const previous = custom.current;
assert.equal(custom.rateAt(context.utc.getTime()), 0);
for (const operation of [
  () => custom.select('unknown'),
  () => custom.select('custom', {}, null),
  () => custom.select('custom', {}, { ...context, utc: new Date(NaN) }),
  () => custom.select('custom', { r: 3, zhr: 0.5 }, context),
  () => custom.select('perseids', { speed: 15 }),
  () => custom.reconfigure({ ra: -1, dec: 0 }, context.utc),
  () => custom.reconfigure({ ra: 360, dec: 0 }, context.utc),
  () => custom.reconfigure({ ra: 0, dec: 91 }, context.utc),
  ...[NaN, 0, 10.99, Infinity].map(value => () => custom.reconfigure(context.radiant, context.utc, value)),
]) {
  assert.throws(operation, RangeError);
  assert.equal(custom.current, previous, 'A rejected transition leaves the active shower intact');
  assert.deepEqual(custom.parameters, { zhr: 0, r: 2.2, speed: 11 });
}
for (const year of [1600, 2000, 2026, 2399]) {
  for (let month = 0; month < 12; month++) {
    const utc = new Date(Date.UTC(year, month, 15));
    for (let ra = 0; ra < 360; ra += 15) {
      for (let dec = -90; dec <= 90; dec += 15) {
        custom.select('custom', { zhr: 12000, r: 1.75 }, { radiant: { ra, dec }, utc });
        const { limits: { speed: { min, max } }, speed, speedCeiling } = custom.current;
        assert(min <= speed && speed <= max && max <= speedCeiling && speedCeiling <= 72);
        assert(!validParameter(custom.current, 'speed', max + 0.1));
        custom.edit('speed', max);
        custom.reconfigure({ ra, dec }, new Date(utc.getTime() + 182 * 24 * hour));
        assert.equal(custom.current.speed, Math.min(max, custom.current.limits.speed.max));
        assert.deepEqual(custom.activity.peaks, []);
        assert.equal(custom.rateAt(utc.getTime()), 12000);
        assert.equal(custom.current.r, 1.75);
      }
    }
  }
}
console.log('Shower presets, source links, radiant drift and activity profiles passed.');
