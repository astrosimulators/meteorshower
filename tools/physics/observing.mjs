// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {
  findNightWindow as nightSteps, minute, observingBands,
  isPeakTime, universalTimeLabel, peakObstruction, peakRadiantAltitude, visiblePeaks,
} from '../../site/sky/observing.js';
import { darkSkyLuminance } from '../../site/sky/photometry.js';
import { skyCondition } from '../../site/sky/night-light.js';
import { zoomWindow, labelPositions, span, fraction, instant } from '../../site/ui/timeline-window.js';
import {
  eventWindow, firstNight, formatSolarClock, inCalendar, lastNight, nightDate, nightSelection, shiftDate, validViewTime,
} from '../../site/sky/observing-date.js';

function finishPlanning(steps) {
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

const findNightWindow = (...args) => finishPlanning(nightSteps(...args));
const bands = (...args) => finishPlanning(observingBands(...args));
const radiantWindows = (...args) => bands(...args).radiant;
const hour = 60 * minute;
assert.equal(universalTimeLabel(new Date('1833-11-13T09:36Z')), 'UT');
assert.equal(universalTimeLabel(new Date('2001-11-18T18:16Z')), 'UTC');
const reference = Date.UTC(2001, 10, 18, 2);
const equinoxSun = time => -70 * Math.cos(2 * Math.PI * time / (24 * hour));
const night = findNightWindow(reference, equinoxSun);
assert(night.start < reference && night.end > reference);
assert(Math.abs(equinoxSun(night.start) + 50 / 60) < 0.006);
assert(Math.abs(equinoxSun(night.end) + 50 / 60) < 0.006);
assert.equal(findNightWindow(reference, () => 10), null, 'Polar day should have no nearby night window');

// Twilight follows the Sun, even if a polar window starts at dawn.
const dark = { altitude: -20, night: 1, solar: 0, moon: 0 };
const bright = { ...dark, altitude: -10, solar: 30 };
const moon = { ...dark, moon: 0.4 };
assert.equal(skyCondition(bright, dark, 0, 0), 'dusk');
assert.equal(skyCondition(bright, dark, 0.9, 0), 'dark');
assert.equal(skyCondition(dark, bright, 0.3, 0), 'dawn');
assert.equal(skyCondition(dark, bright, 1, 0), 'dawn');
assert.equal(skyCondition(dark, moon, 0.5, 0), 'dark');
assert.equal(skyCondition(dark, moon, 0.51, 0), 'moonlit');
assert.equal(skyCondition(moon, bright, 0.1, 0), 'dark', 'Residual sunlight counts in the moonless baseline');

// Bracket the 0.20 mag change, including bright skies where the Moon can
// materially affect the view while artificial light is still stronger.
for (const artificial of [0, 0.5, 1, 4, 100]) {
  const condition = deltaMag => {
    const night = darkSkyLuminance;
    const light = { ...dark, night, moon: night * (1 + artificial) * (10 ** (deltaMag / 2.5) - 1) };
    return skyCondition(light, light, 0, night * artificial);
  };
  assert.equal(condition(0.199), artificial > 1 ? 'skyglow' : 'dark');
  assert.equal(condition(0.201), 'moonlit');
}

const band = { ...dark, night: 0.00036 };
assert.equal(skyCondition(band, band, 0, 0.000297), 'skyglow');

const midnightStorm = Date.UTC(1833, 10, 13, 9, 36);
assert.equal(span(eventWindow({ type: 'reconstructed', peaks: [midnightStorm] }, -144, midnightStorm)), 48 * hour);

// Preserve the UTC cursor across site changes without losing part of a storm.
const leonids = { type: 'reconstructed', peaks: ['10:39', '18:16'].map(t => Date.parse('2001-11-18T' + t + 'Z')) };
const retained = Date.parse('2001-11-17T03:28Z');
const moved = eventWindow(leonids, 0, retained);
assert(moved.start <= retained && moved.end >= leonids.peaks.at(-1));
for (const time of [retained - 30 * 24 * hour, retained + 30 * 24 * hour]) {
  const local = eventWindow(leonids, 0, time);
  assert.equal(span(local), 72 * hour);
  assert(local.start <= time && time <= local.end);
}

// Overview endpoints stay fixed for a full event in any solar time zone.
for (const longitude of [-180, -94.91, 0, 32.89, 180]) {
  for (const type of ['forecast', 'annual']) {
    const activity = { type, peaks: [reference, reference + 27 * hour] };
    const bounds = eventWindow(activity, longitude, reference);
    assert(span(bounds) >= 48 * hour);
    for (const next of [-180, -0.125, 180]) {
      for (const time of [bounds.start, bounds.end]) {
        const other = eventWindow(activity, next, time);
        assert(other.start <= time && time <= other.end);
        assert(activity.peaks.every(t => t >= other.start && t <= other.end));
      }
    }
    for (const time of [bounds.start, ...activity.peaks, bounds.end]) {
      assert.deepEqual(eventWindow(activity, longitude, time), bounds);
      for (const duration of [0, hour, 6 * hour, 10 * 24 * hour]) {
        const zoom = zoomWindow(bounds, time, duration);
        assert(zoom.start >= bounds.start && zoom.end <= bounds.end);
        assert(zoom.start <= time && time <= zoom.end);
        assert(span(zoom) >= 30 * minute);
        assert(Math.abs(instant(zoom, fraction(zoom, time), span(zoom) / minute) - time) <= minute / 2);
      }
    }
  }
}
for (const positions of [[0, .001, .1], [.95, .99, 1], [.4, .41, .42]]) {
  const centers = labelPositions(positions, 232);
  assert(centers[0] >= 22 && centers[2] <= 210);
  assert(centers.every((x, i) => !i || x - centers[i - 1] >= 44));
}
assert.equal(skyCondition(bright, { ...bright, altitude: 5 }, 1, 0), 'day');
const calendar = findNightWindow(Date.parse('2001-11-18T00:00:00Z'), () => -22);
assert.equal(calendar.end - calendar.start, 24 * hour - 1);
assert.equal(nightDate(calendar.start, 0), nightDate(calendar.end, 0));
assert.notEqual(nightDate(calendar.start, 0), nightDate(calendar.end + 1, 0));
assert.equal(findNightWindow(reference, time => time < reference - 13 * hour ? -25 : 10), null);
assert(!validViewTime(Date.parse(firstNight) - 1));
assert(!validViewTime(Date.parse(lastNight) + 48 * hour));
for (const longitude of [-180, -125.517, -0.987654, 0, 12.345678, 139.691712, 151.2, 180]) {
  const offset = Math.round(longitude * 4 * minute);
  const firstNoon = Date.parse(firstNight) + 12 * hour - offset;
  const lastNoon = Date.parse(lastNight) + 36 * hour - offset;
  assert(!inCalendar(nightDate(firstNoon - 1, longitude)) && inCalendar(nightDate(firstNoon, longitude)));
  assert(inCalendar(nightDate(lastNoon - 1, longitude)) && !inCalendar(nightDate(lastNoon, longitude)));
  assert(validViewTime(firstNoon) && validViewTime(lastNoon - 1));
  const midnight = Date.parse('2024-03-01') - offset;
  assert.equal(formatSolarClock(midnight, longitude), '00:00');
  assert.equal(formatSolarClock(midnight - 1, longitude), '23:59');
  for (const solarTime of [-12 * hour, -minute, 0, 11 * hour + 59 * minute]) {
    assert.deepEqual(nightSelection(midnight + solarTime, longitude), { date: '2024-02-29', solarTime });
  }
}
assert.equal(shiftDate('2024-02-28', 1), '2024-02-29');
assert.equal(shiftDate('2100-02-28', 1), '2100-03-01');
const fullNight = { start: reference, end: reference + 12 * hour };
const crossing = reference + 4 * hour + 42_000;
const rising = radiantWindows(fullNight, time => time - crossing);
assert.equal(rising.length, 1);
assert(rising[0][0] > crossing && rising[0][0] - crossing <= 1000);
assert.equal(rising[0][1], fullNight.end);
const falling = radiantWindows(fullNight, time => crossing - time);
assert(falling[0][1] < crossing && crossing - falling[0][1] <= 1000);
assert.deepEqual(radiantWindows(fullNight, () => 1), [[fullNight.start, fullNight.end]]);
assert.deepEqual(radiantWindows(fullNight, () => 0), []);
assert.equal(formatSolarClock(Date.UTC(2001, 10, 18, 18, 16), 128), '02:48');
assert.equal(formatSolarClock(Date.UTC(2002, 10, 19, 10, 46), -111.66), '03:19');
const equator = { latitude: 0, longitude: 0 };
const early = { date: new Date(10), geometry: { sun: [-1, 0, 0], radiant: [1, 0, 0] } };
const late = { ...early, date: new Date(40) };
assert(isPeakTime(new Date(999), early.date));
assert(!isPeakTime(new Date(1010), early.date));
assert.equal(peakRadiantAltitude(early, equator), 90);
assert.equal(Math.round(peakRadiantAltitude(early, { latitude: 30, longitude: 0 })), 60);
assert.equal(peakObstruction(early, equator), null);
assert.equal(peakObstruction({ geometry: { sun: [1, 0, 0], radiant: [1, 0, 0] } }, equator), 'daylight');
const below = { ...early, geometry: { sun: [-1, 0, 0], radiant: [-1, 0, 0] } };
assert.equal(peakObstruction(below, equator), 'below');
assert.deepEqual(visiblePeaks([early, below, late], equator), [early, late]);

// The map and timeline agree at the solar limit (inclusive) and the
// geometric horizon (exclusive). Keep the two independent slider bands.
const bounds = { start: 0, end: 2 * hour };
const whole = [[bounds.start, bounds.end]];
const radians = Math.PI / 180;
const windows = (sun, height = () => 1) =>
  bands(bounds, height, time => sun(time) * radians).observing;
for (const sun of [-18, -12.01, -12, -11.99, -1, 0, 10]) {
  for (const height of [-0.1, 0, 0.1]) {
    const geometry = { sun: [Math.sin(sun * radians), 0, 0], radiant: [height, 0, 0] };
    const visible = sun <= -12 && height > 0;
    assert.equal(peakObstruction({ geometry }, equator) === null, visible);
    assert.deepEqual(windows(() => sun, () => height), visible ? whole : []);
  }
}
// Both crossings are refined inside the interval even when the two
// endpoints come from different probes. Keep partial and split windows.
const solarDip = time => -14 + Math.abs(time / minute - 60) / 15;
assert.deepEqual(windows(solarDip), [[30 * minute, 90 * minute]]);
const split = windows(solarDip, t => Math.abs(t - hour) - 10 * minute);
assert.equal(split.length, 2);
assert.equal(split[0][0], 30 * minute);
assert.equal(split[1][1], 90 * minute);
assert(50 * minute - split[0][1] > 0 && 50 * minute - split[0][1] < 1000);
assert(split[1][0] - 70 * minute > 0 && split[1][0] - 70 * minute < 1000);
assert.deepEqual(windows(solarDip, t => 30 * minute - t), []);
assert.deepEqual(windows(t => solarDip(t) + 2), []);
assert.deepEqual(windows(t => -24 - solarDip(t)), [[0, 30 * minute], [90 * minute, 2 * hour]]);
assert.deepEqual(windows(() => -20, () => -1), []);
assert.deepEqual(bands(bounds, () => 1), { radiant: whole, observing: [] });
// A very short overlap can fall entirely between the five-minute probes.
const sliver = windows(t => -12 + (t - 63 * minute) / hour, t => t - 62 * minute);
assert.equal(sliver.length, 1);
assert(sliver[0][1] - sliver[0][0] > 58_000);
