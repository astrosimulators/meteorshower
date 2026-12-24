// SPDX-License-Identifier: AGPL-3.0-only
import { minute } from './observing.js';

// A night is named for its local mean solar evening. The day rolls over
// at noon, so moving the slider through midnight never changes the date.
const day = 1440 * minute;
// Use the same integer offset in both directions. A fraction of a
// millisecond at a city longitude can otherwise display midnight as 23:59.
const solarOffset = longitude => Math.round(longitude * 4 * minute);
const solarClock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
export const solarTime = (utc, longitude) => utc + solarOffset(longitude);
export const formatSolarClock = (utc, longitude) => solarClock.format(solarTime(utc, longitude));
export const firstNight = '1600-01-01';
export const lastNight = '2399-12-31';
export const nightDate = (time, longitude) =>
  new Date(solarTime(time, longitude) - day / 2).toISOString().slice(0, 10);
export const shiftDate = (date, days) => new Date(Date.parse(date) + days * day).toISOString().slice(0, 10);

export const inCalendar = date => date >= firstNight && date <= lastNight;
export const calendarYears = firstNight.slice(0, 4) + '–' + lastNight.slice(0, 4);

// A shared instant can originate on either side of the date line. The
// earliest opening noon is at +180°, the latest closing noon at −180°.
export const validViewTime = time => time >= Date.parse(firstNight) && time < Date.parse(lastNight) + 2 * day;

export const solarMidnight = (date, longitude) => Date.parse(date) + day - solarOffset(longitude);

export function timeInNight(night, midnight, solarTime) {
  if (!night) return midnight;
  const time = midnight + solarTime;
  return time >= night.start && time <= night.end ? time : Math.round((night.start + night.end) / 2);
}

export function nightSelection(time, longitude) {
  const date = nightDate(time, longitude);
  return { date, solarTime: time - solarMidnight(date, longitude) };
}

// Anchor the overview to local solar noons. Include the nights on either
// side of daytime peaks, even at the date line. Links far outside the
// event get a bounded local view until the visitor jumps back to a peak.
export function eventWindow({ peaks, type }, longitude, time) {
  const noon = instant => solarMidnight(nightDate(instant, longitude), longitude) - day / 2;
  const pad = type === 'annual' ? day : day / 2;
  const start = noon(peaks[0] - pad);
  // Include the last padded instant even at exactly noon. A storm
  // centered on solar midnight must still show an adjacent night.
  const end = noon(peaks.at(-1) + pad) + day;
  if (time >= start && time <= end) return { start, end };
  const anchor = noon(time);
  // A change of longitude can move either solar noon by up to a day.
  // Extend just the affected end. Only use a separate three-day chart
  // when it contains no peak, so Full chart always shows the whole event.
  const nearby = { start: anchor - day, end: anchor + 2 * day };
  if (time < start - day && nearby.end < peaks[0]) return nearby;
  if (time > end + day && nearby.start > peaks.at(-1)) return nearby;
  return { start: Math.min(start, anchor), end: Math.max(end, anchor + day) };
}
