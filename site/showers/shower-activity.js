// SPDX-License-Identifier: AGPL-3.0-only
import { minute } from '../sky/observing.js';
import { compileProfile, season } from './activity-profile.js';
import { stormRecords } from './storm-records.js';

// A steady shower still uses the same altitude and visibility calculation
// as a catalog event. Only its intrinsic activity is independent of time.
export const steadyActivity = { type: 'steady', peaks: [], samples: [], at: (_, zhr) => zhr };

// Jenniskens core and background, in log10 ZHR per degree of solar longitude.
const slopes = {
  quadrantids: [[110, 2.5, 2.5], [20, 0.37, 0.45]],
  perseids: [[70, 0.35, 0.35], [23, 0.05, 0.092]],
  geminids: [[74, 0.59, 0.81], [18, 0.09, 0.31]],
};

// The map key and chart labels share chronological order.
function viewingPeaks(id, preset) {
  if (preset.annual) return preset.annual.peaks;
  const { encounters = [] } = stormRecords[id];
  const { epoch } = preset;
  return [epoch, ...encounters.map(offset => epoch + offset * minute)].sort((a, b) => a - b);
}

// Compile once on selection. The map, timeline, estimator and live stream
// all scale the same total activity to the visitor's chosen maximum.
export function showerActivity(id, preset) {
  const { annual, epoch, zhr } = preset;
  const storm = stormRecords[id];
  const type = annual ? 'annual' : storm.type;
  const kind = annual?.kind ?? type;
  const peak = annual?.peak ?? epoch;
  const { samples, rate } = compileProfile(annual ? {
    seasons: [season(annual.center, slopes[id], annual.seasonalZhr, annual.coreChange)],
    features: annual.features,
  } : storm.profile(epoch, zhr));
  const peaks = viewingPeaks(id, preset);
  const maximum = rate(peak);
  return {
    type, kind, peak, peaks, samples,
    at(time, peakZhr) {
      // Overlapping components can shift a fitted crest slightly between samples.
      return peakZhr * Math.min(1, rate(time) / maximum);
    },
  };
}
