// SPDX-License-Identifier: AGPL-3.0-only
import { pulse, relativePulse, series } from './activity-profile.js';

// Selected optical returns. Times are UTC, widths in minutes. Rates are
// total visual ZHR unless the source gives a ratio to nearby activity.
// A core replaces the main crest. Features have their own viewing windows.
// Details mark additional crests without redefining the maximum.
// A pattern describes the main crests over the whole return. It is
// independent of the evidence kind and the number of viewing windows.
// See docs/shower-audit.md for reductions, uncertainties and width proxies.
const utc = stamp => Date.parse(stamp + 'Z');

function earlyOutburst(stamp, total, width) {
  return { kind: 'outburst', pattern: 'double', features: [pulse(utc(stamp), total, width / 2)] };
}

const perseids = {
  // Brown & Rendtel visual totals, Jenniskens et al. filament widths.
  1991: earlyOutburst('1991-08-12T15:29', 284, 48),
  1992: earlyOutburst('1992-08-11T20:00', 220, 75),
  1993: { kind: 'outburst', pattern: 'double', features: [pulse(utc('1993-08-12T03:24'), 264, 40, 20)] },
  1994: earlyOutburst('1994-08-12T10:58', 238, 60),
  // The weaker filament years support enhancements with uncertain amplitudes.
  1995: { kind: 'observed', pattern: 'double', features: [pulse(utc('1995-08-12T18:25'), 160, 28)] },
  1996: { kind: 'observed', pattern: 'double', features: [pulse(utc('1996-08-12T00:37'), 162, 41)] },
  2004: earlyOutburst('2004-08-11T20:56', 187, 55),
  // Two separate outbursts bracket the usual maximum. All three can be selected.
  2009: { kind: 'outburst', features: [
    pulse(utc('2009-08-12T08:06'), 120, 15),
    pulse(utc('2009-08-13T06:09'), 180, 30),
  ] },
  2015: { kind: 'observed', seasonalZhr: 130 },
  2016: { kind: 'outburst', features: [series(utc('2016-08-11T23:17'), [
    [-240, null], [-137, 100], [-57, 150], [-17, 150], [0, 320], [19, 185], [29, 130],
    [43, 115], [103, 115], [140, 175], [178, 175], [300, null],
  ])] },
  2018: { kind: 'observed', pattern: 'double', features: [series(utc('2018-08-14T00:14'), [
    [-240, null], [-177, 52], [-151, 58], [-120, 73], [-93, 61], [-62, 72], [-33, 68],
    [0, 86], [29, 76], [58, 75], [86, 72], [115, 69], [145, 67], [171, 60], [240, null],
  ])] },
  // CAMS fitted +130 above the local background of about 42.
  2021: { kind: 'outburst', pattern: 'double', features: [pulse(utc('2021-08-14T08:12'), 172, 60, 60, 'lorentzian')] },
  2024: { kind: 'observed', pattern: 'double', features: [pulse(utc('2024-08-13T07:30'), 90, 60)] },
  2027: { kind: 'forecast', seasonalZhr: 120 },
  // Moderate combined scenario. Borrow the measured 2004 width, not
  // the forecast time uncertainty. Keep the ordinary crossing accessible.
  2028: { kind: 'possible', seasonalZhr: 120, features: [pulse(utc('2028-08-12T05:30'), 275, 27.5)] },
};

// Sampled cores use minutes from the stated UTC reference. The strongest
// sample sets both the map time and the editable total. Null edges rejoin
// the two-component season outside the observations.
const quadrantids = {
  1992: { kind: 'observed', pattern: 'strong', core: { total: 145 } },
  1995: { kind: 'observed', pattern: 'strong', core: { total: 140 } },
  2008: { kind: 'observed', core: series(utc('2008-01-04T09:00'), [
    [-720, null], [-420, 60], [-120, 60], [0, 80], [120, 60], [360, null],
  ]) },
  2009: { kind: 'observed', pattern: 'strong', core: series(utc('2009-01-03T10:00'), [
    [-900, null], [-600, 40], [-360, 75], [-270, 105], [-120, 105], [-60, 140],
    [0, 145], [180, 140], [300, 130], [450, 110], [540, 76], [690, 65], [1080, null],
  ]) },
  2014: { kind: 'observed', pattern: 'strong', core: series(utc('2014-01-03T19:00'), [
    [-420, null], [-120, 135], [-60, 136], [0, 150], [60, 146], [120, 135], [420, null],
  ]) },
  // Use the measured visual enhancement over the rising branch. The
  // reported 30 minutes are treated as the FWHM of the excess.
  2016: { kind: 'observed', pattern: 'double', core: series(utc('2016-01-04T08:30'), [
    [-1140, null], [-960, 18], [-540, 35], [-420, 44], [-240, 54], [0, 110],
    [480, 50], [840, null],
  ]), details: [relativePulse(utc('2016-01-04T01:27'), 1.5, 15)] },
  2017: { kind: 'observed', core: series(utc('2017-01-03T10:00'), [
    [-780, null], [-540, 25], [-240, 32], [-120, 67], [0, 80], [360, 68],
    [750, 60], [900, 25], [1080, 16], [1320, null],
  ]) },
  2019: { kind: 'observed', pattern: 'strong', core: series(utc('2019-01-04T02:05'), [
    [-300, null], [-82, 95], [-57, 98], [-30, 110], [0, 120], [30, 110], [52, 101],
    [88, 92], [114, 86], [165, 86], [270, 71], [495, 38], [720, null],
  ]) },
  // Preserve the ratios in Rendtel's two visual plots on the VMDB scale.
  2020: { kind: 'observed', pattern: 'double', core: series(utc('2020-01-04T05:00'), [
    [-840, null], [-600, 24], [-300, 36], [-180, 41], [-120, 52], [-60, 67],
    [0, 71], [180, 53], [360, 23], [600, null],
  ]), details: [relativePulse(utc('2020-01-04T02:00'), 80 / 48, 15)] },
  2021: { kind: 'observed', core: { time: utc('2021-01-03T12:00'), total: 96 } },
  2022: { kind: 'observed', core: series(utc('2022-01-03T21:33'), [
    [-600, null], [-118, 39], [0, 44], [90, 39], [232, 39], [349, 30], [600, null],
  ]) },
  2023: { kind: 'observed', core: series(utc('2023-01-04T03:30'), [
    [-360, null], [-80, 36], [-30, 41], [0, 45], [30, 41], [90, 38], [150, 38], [420, null],
  ]) },
  2025: { kind: 'observed', pattern: 'double', core: { time: utc('2025-01-03T11:33'), total: 65 },
    details: [series(utc('2025-01-03T20:30'), [
      [-180, null], [-90, 30], [0, 50], [120, null],
    ])] },
};

const geminids = {
  2018: { kind: 'observed', seasonalZhr: 130, features: [series(utc('2018-12-13T07:45'), [
    [-525, null], [-315, 70], [-195, 38], [0, 75], [135, 45], [300, null],
  ])] },
};

const records = { perseids, quadrantids, geminids };
export const annualRecord = (id, year) => records[id]?.[year];
