// SPDX-License-Identifier: AGPL-3.0-only
import { annualPeaks, firstYear, lastYear } from './annual-peaks.js';
import { annualBaseline } from './annual-trends.js';
import { annualRecord } from './annual-records.js';
import { minute } from '../sky/observing.js';

export { firstYear, lastYear };
export const isAnnual = id => Object.hasOwn(annualPeaks, id);
export const validYear = year => Number.isInteger(year) && year >= firstYear && year <= lastYear;

// Radiant drift always refers to this longitude crossing, even if a dust
// trail moves the strongest activity to a different observing night.
export function annualCrossing(id, year) {
  if (!isAnnual(id) || !validYear(year)) throw new RangeError('Unknown annual shower or year');
  return Date.UTC(year, 0, 1) + annualPeaks[id][year - firstYear] * minute;
}

// Keep the current return through the last nearby observing night. An
// explicit selection or shared link always takes precedence over today.
export function upcomingYear(id, now = Date.now()) {
  const year = new Date(now).getUTCFullYear();
  if (year < firstYear) return firstYear;
  if (year >= lastYear) return lastYear;
  const { peaks } = annualReturn(id, year);
  return now > peaks.at(-1) + 1440 * minute ? year + 1 : year;
}

const isForecast = kind => kind === 'possible' || kind === 'forecast';

// One marker fits the year picker. An outburst can also be one of two
// peaks, so keep both facts on the return for the chart.
export function annualMarker(id, year) {
  const record = annualRecord(id, year);
  if (isForecast(record?.kind)) return 'forecast';
  if (record?.kind === 'outburst') return 'outburst';
  return record?.pattern ?? null;
}

// Resolve dates and totals without evaluating a curve. This also lets
// the picker preview another return without changing the live simulation.
export function annualReturn(id, year) {
  const epoch = annualCrossing(id, year);
  const record = annualRecord(id, year);
  const core = record?.core;
  const center = core?.time ?? epoch;
  const baseline = annualBaseline(id, year);
  const seasonalZhr = record?.seasonalZhr ?? baseline.zhr;
  const total = core?.total ?? seasonalZhr;
  // Relative enhancements are targets too, but only measured totals
  // can set the normalization of a return.
  const windows = [{ time: center, total }, ...(record?.features ?? [])];
  windows.sort((a, b) => b.total - a.total);
  const peaks = [...windows, ...(record?.details ?? [])].map(window => window.time).sort((a, b) => a - b);
  const features = [...(record?.features ?? []), ...(record?.details ?? [])];
  if (core?.points) features.unshift(core);
  return {
    epoch, center, seasonalZhr, coreChange: total - seasonalZhr, features,
    kind: record?.kind ?? baseline.kind, pattern: record?.pattern, forecast: isForecast(record?.kind),
    peak: windows[0].time, zhr: windows[0].total, peaks,
  };
}
