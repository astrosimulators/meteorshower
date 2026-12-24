// SPDX-License-Identifier: AGPL-3.0-only
import { minute } from '../sky/observing.js';
import { offsetByLongitude, pulse, season, series } from './activity-profile.js';

// Fixed returns, grouped by the evidence for the shape of their activity.
// epoch and zhr come from presets.js. Encounters mark distinct modeled crests
// in minutes relative to the primary. See docs/shower-audit.md for assumptions.
const leonids = (center, zhr = 15) => season(center, [[19, 0.55, 0.55], [4, 0.025, 0.15]], zhr);
const gaussian = (time, total, rise, fall = rise) => pulse(time, total, rise, fall, 'gaussian');
const angular = part => ({ ...part, angular: true });
const halfWidth = sigma => sigma * Math.sqrt(2 * Math.LN2);

// Brown's node minus storm longitude, in degrees. The older duration
// estimates use a reconstructed span above total ZHR 100 (Beech).
function duration(nodeOffset, hours) {
  return {
    type: 'reconstructed',
    profile: (peak, zhr) => ({
      seasons: [leonids(offsetByLongitude(peak, nodeOffset))],
      features: [{ ...gaussian(peak, zhr, hours * 30), threshold: 100 }],
    }),
  };
}

// Jenniskens' broad outburst component under Brown's Gaussian fit.
// Constrain the half width of the combined storm on both sides.
function historical(nodeOffset, sigma, broad) {
  return {
    type: 'reconstructed',
    profile: (peak, zhr) => ({
      seasons: [leonids(offsetByLongitude(peak, nodeOffset)), season(peak, [[broad, 6, 6]])],
      features: [{ ...angular(gaussian(peak, zhr, halfWidth(sigma))), threshold: zhr / 2 }],
    }),
  };
}

// Jenniskens (1995), Tables 1b–c. For Draconids the faint, broad
// component is an analogue from 1985, confined to an active return.
const draconidWing = peak => season(peak, [[4, 1.2, 1.2]]);
function steepStorm(slope, wing) {
  return {
    type: 'observed',
    profile: (peak, zhr) => ({
      seasons: wing ? [wing(peak)] : [],
      features: [angular(pulse(peak, zhr, Math.log10(2) / slope))],
    }),
  };
}

// Brown (1999), Fig. 16 and §4.6. Schematic shoulders under the
// measured core. Null endpoints rejoin the ordinary season.
function profile1966(peak, zhr) {
  return {
    seasons: [leonids(offsetByLongitude(peak, -0.03))],
    features: [
      series(peak, [
        [-1440, null], [-720, 15], [-210, 15], [-129, 100], [-75, 500],
        [60, 500], [130, 130], [185, 40], [480, 20], [720, 15], [1440, null],
      ]),
      angular(gaussian(peak, zhr, halfWidth(0.011))),
    ],
  };
}

// Adopted ordinary maxima at solar longitude 235.27° J2000, except
// 2094 (236.95791° proxy). Both 2034 scenarios use the same season.
const season1999 = Date.parse('1999-11-18T01:38Z');
const season2001 = Date.parse('2001-11-17T13:56Z');
const season2002 = Date.parse('2002-11-17T20:05Z');
const season2033 = Date.parse('2033-11-17T18:56Z');
const season2034 = Date.parse('2034-11-18T01:00Z');
const season2094 = Date.parse('2094-11-20T02:26Z');

// Arlt et al. visual totals. Only the first maximum is a storm.
const late1999 = 838; // 16:00 UTC
function profile1999(peak, zhr) {
  const crest = (time, total, width) => angular(pulse(time, total, width, width, 'lorentzian'));
  return {
    seasons: [leonids(season1999)],
    features: [crest(peak, zhr, 0.018), crest(peak + late1999 * minute, 180, 0.155)],
  };
}

// Molau and Arlt, Table 1 and Fig. 1. The exact peak rates anchor
// points read from the published visual profile. The preliminary
// IMO table supplies the rates outside the plotted hours (09–20 UTC).
const northAmerica2001 = -457; // 10:39 UTC
// The last non-null knot represents the SPA estimate for the following night.
const leonids2001 = [
  [-4687, null],
  [-3967, 10.7], [-2298, 16.9], [-1165, 33.6], [-896, 92], [-632, 141], [-561, 240],
  [-556, 430], [-534, 610], [-514, 600], [-496, 820], [-481, 1060],
  [-466, 1450], [northAmerica2001, 1620], [-445, 1390], [-433, 1610], [-424, 1370],
  [-415, 1110], [-410, 870], [-402, 610], [-396, 560], [-376, 420], [-356, 360], [-336, 350],
  [-318, 280], [-282, 320], [-242, 400], [-196, 340], [-122, 430],
  [-84, 820], [-60, 1020], [-43, 1490], [-25, 1630], [-14, 2730],
  [-5, 3090], [0, 3430], [6, 3090], [8, 2810], [14, 3000], [20, 2590],
  [33, 1800], [43, 1760], [60, 1330], [77, 1140], [91, 940], [114, 780],
  [124, 636], [285, 209], [704, 70], [1424, null],
];

// The two IMO maxima and their half-maximum widths anchor the narrow cores.
// McBeath's visual profile (Fig. 3) supplies the rates farther from the peaks.
const europe2002 = -396; // 04:10 UTC
// Outer bins from the IMO preliminary report, 22 November 2002.
const leonids2002 = [
  [-4486, null], [-3766, 19], [-3346, 6], [-2206, 37], [-1846, 26], [-886, 98],
  [-671, 95], [-611, 105], [-586, 195], [-526, 270], [-466, 455], [-436, 650],
  [-415.5, 1255], [europe2002, 2510], [-376.5, 1255], [-346, 650],
  [-316, 360], [-286, 240], [-256, 220], [-166, 160], [-136, 215],
  [-106, 350], [-76, 415], [-46, 555], [-26, 950],
  [-12.5, 1470], [0, 2940], [12.5, 1470], [34, 700], [44, 430], [64, 430], [109, 200],
  [674, 123], [1094, 10], [1814, null],
];

// Gaussian approximations to Abe's plotted totals, Figs. 9–10.
const abeSeason = center => season(center, [[24, 0.2, 0.2]]);
const late2034 = 1215; // 23:45 UTC

// Vaubaillon et al., Table 5. Individual trail contributions are
// additive, including the two just a minute apart. Only the combined
// profile is scaled to the editor maximum. Unknown widths here and
// in 2094 borrow the 1999 half width in minutes.
const trailWidth = 25.7;
const first2034 = -423;
const second2034 = -67;
const trails2034 = [
  [first2034, 1050], [-303, 70], [-189, 90], [-129, 350], [second2034, 1350], [-1, 20], [0, 1500],
];

// These forecasts specify a total for each distinct encounter. Derive
// both the selectable offsets and their curve components from one list.
function estimatedStorm(background, secondary, rise, fall = rise) {
  return {
    type: 'estimated',
    encounters: secondary.map(([offset]) => offset),
    profile: (peak, zhr) => ({
      seasons: [background(peak)],
      features: [[0, zhr], ...secondary].sort(([a], [b]) => a - b).map(([offset, total]) =>
        gaussian(peak + offset * minute, total, rise, fall)),
    }),
  };
}

export const stormRecords = {
  'leonids-1799': duration(0.23, 4.8),
  'leonids-1832': duration(-0.03, 9.6),
  'leonids-1833': duration(-0.02, 5),
  'leonids-1866': historical(-0.05, 0.017, 1000),
  'leonids-1867': historical(-0.13, 0.022, 350),
  'andromedids-1872': steepStorm(10.5),
  'andromedids-1885': steepStorm(9.5, peak => season(peak, [[100, 0.30, 1.4]])),
  'draconids-1933': steepStorm(24, draconidWing),
  'draconids-1946': steepStorm(17, draconidWing),
  'leonids-1966': { type: 'observed', profile: profile1966 },
  'leonids-1999': { type: 'observed', encounters: [late1999], profile: profile1999 },
  'leonids-2001': {
    type: 'observed', encounters: [northAmerica2001],
    profile: peak => ({ seasons: [leonids(season2001)], features: [series(peak, leonids2001)] }),
  },
  'leonids-2002': {
    type: 'observed', encounters: [europe2002],
    profile: peak => ({ seasons: [leonids(season2002)], features: [series(peak, leonids2002)] }),
  },
  'leonids-2033': {
    type: 'forecast',
    profile: (peak, zhr) => ({ seasons: [abeSeason(season2033)], features: [gaussian(peak, zhr, 162)] }),
  },
  'leonids-2034': {
    type: 'forecast', encounters: [late2034],
    profile: (peak, zhr) => ({
      seasons: [abeSeason(season2034)],
      features: [gaussian(peak, zhr, 170), gaussian(peak + late2034 * minute, 1200, 147)],
    }),
  },
  'leonids-2034-nov19': {
    type: 'estimated', encounters: [first2034, second2034],
    profile: (peak, zhr) => ({
      seasons: [abeSeason(season2034)],
      features: [{ time: peak, total: zhr, trails: trails2034, width: trailWidth }],
    }),
  },
  'leonids-2094': estimatedStorm(() => leonids(season2094, 30), [[-656, 850], [-276, 125]], trailWidth),
  'draconids-2098': estimatedStorm(draconidWing, [[177, 500], [660, 150]], 49, 31),
};
