// SPDX-License-Identifier: AGPL-3.0-only

import { sites } from '../sky/observing-sites.js';

// Peak radiants are geocentric J2000 in degrees. Drift is per degree of
// solar longitude. Speeds refer to atmospheric entry in km/s. Sources,
// fitted widths, and assumptions by event are in docs/shower-audit.md.
const leonidFlight = { stream: 'leonids', radiantDrift: [0.66, -0.33], speed: 71, targetAltitude: 99, maximumMass: 7.3 };
const draconidFlight = { stream: 'draconids', targetAltitude: 97, maximumMass: 5.4 };
const andromedidFlight = { stream: 'andromedids', r: 3.6, speed: 20, targetAltitude: 95, maximumMass: 1 };

export const annualPresets = {
  quadrantids: { stream: 'quadrantids', label: 'Quadrantids', labelZh: '象限仪座流星雨',
    ra: 230, dec: 49, radiantDrift: [0.6, -0.3], zhr: 80, r: 2.1, speed: 41,
    targetAltitude: 95, maximumMass: 1, source: 'quadrantids' },
  perseids: { stream: 'perseids', label: 'Perseids', labelZh: '英仙座流星雨',
    ra: 48, dec: 58, radiantDrift: [1.3, 0.1], zhr: 100, r: 2.2, speed: 59,
    targetAltitude: 99, maximumMass: 3.4, source: 'perseids' },
  geminids: { stream: 'geminids', label: 'Geminids', labelZh: '双子座流星雨',
    ra: 112, dec: 33, radiantDrift: [1, 0.1], zhr: 150, r: 2.6, speed: 35,
    targetAltitude: 92, maximumMass: 4, source: 'geminids' },
};

export const showerGroups = [
  { label: 'Annual showers', labelZh: '常规流星雨',
    shortLabel: 'Annual', shortLabelZh: '常规', presets: annualPresets },
  { label: 'Historical storms', labelZh: '历史流星暴',
    shortLabel: 'Storms', shortLabelZh: '历史流星暴', presets: {
    'leonids-1799': { ...leonidFlight, label: '1799 Leonids', labelZh: '1799年 狮子座流星雨', zhr: 10000, r: 2.5,
      ra: 152.1, dec: 22.8,
      epoch: Date.parse('1799-11-12T08:24Z'), source: 'early-leonid-storms', observer: sites.cumana },
    'leonids-1832': { ...leonidFlight, label: '1832 Leonids', labelZh: '1832年 狮子座流星雨', zhr: 2000, r: 2.5,
      ra: 152.3, dec: 22.6,
      epoch: Date.parse('1832-11-13T04:48Z'), source: 'early-leonid-storms', observer: sites.geneva },
    'leonids-1833': { ...leonidFlight, label: '1833 Leonids', labelZh: '1833年 狮子座流星雨', zhr: 60000, r: 2.5,
      ra: 152.3, dec: 22.6,
      epoch: Date.parse('1833-11-13T09:36Z'), source: 'early-leonid-storms', observer: sites.princeton },
    'leonids-1866': { ...leonidFlight, label: '1866 Leonids', labelZh: '1866年 狮子座流星雨', zhr: 8000, r: 2.5,
      ra: 150, dec: 21.8,
      epoch: Date.parse('1866-11-14T01:12Z'), source: 'early-leonid-storms', observer: sites.london },
    'leonids-1867': { ...leonidFlight, label: '1867 Leonids', labelZh: '1867年 狮子座流星雨', zhr: 4500, r: 2.5,
      ra: 152.5, dec: 22.6,
      epoch: Date.parse('1867-11-14T09:36Z'), source: 'early-leonid-storms', observer: sites.chicago },
    'andromedids-1872': { ...andromedidFlight, label: '1872 Andromedids', labelZh: '1872年 仙女座流星雨', zhr: 7400,
      ra: 27.3, dec: 43.8,
      epoch: Date.parse('1872-11-27T20:40Z'), source: 'andromedid-storms', observer: sites.moncalieri },
    'andromedids-1885': { ...andromedidFlight, label: '1885 Andromedids', labelZh: '1885年 仙女座流星雨', zhr: 6400,
      ra: 26.2, dec: 45.3,
      epoch: Date.parse('1885-11-27T19:49Z'), source: 'andromedid-storms',
      observer: sites.bristol },
    'draconids-1933': { ...draconidFlight, label: '1933 Draconids', labelZh: '1933年 天龙座流星雨', zhr: 10000,
      ra: 262.6, dec: 54.9, r: 3.6, speed: 23,
      epoch: Date.parse('1933-10-09T20:03Z'), source: 'draconids-history', observer: sites.armagh },
    'draconids-1946': { ...draconidFlight, label: '1946 Draconids', labelZh: '1946年 天龙座流星雨', zhr: 12000,
      ra: 262.4, dec: 54.1, r: 3.2, speed: 23,
      epoch: Date.parse('1946-10-10T03:45Z'), source: 'draconids-history', observer: sites.flagstaff },
    'leonids-1966': { ...leonidFlight, label: '1966 Leonids', labelZh: '1966年 狮子座流星雨', zhr: 90000, r: 2.5,
      ra: 153.2, dec: 21.1,
      epoch: Date.parse('1966-11-17T11:54Z'), source: 'leonids-1966', observer: sites.kittPeak },
    'leonids-1999': { ...leonidFlight, label: '1999 Leonids', labelZh: '1999年 狮子座流星雨', zhr: 3700, r: 2.3,
      ra: 153.67, dec: 21.70, radiantDrift: [0.99, -0.36],
      epoch: Date.parse('1999-11-18T02:02Z'), source: 'leonids-1999', observer: sites.negev },
    'leonids-2001': { ...leonidFlight, label: '2001 Leonids', labelZh: '2001年 狮子座流星雨', zhr: 3430, r: 2.1,
      ra: 154.39, dec: 21.45,
      epoch: Date.parse('2001-11-18T18:16Z'), source: 'leonids-2001', observer: sites.okinawa },
    'leonids-2002': { ...leonidFlight, label: '2002 Leonids', labelZh: '2002年 狮子座流星雨', zhr: 2940, r: 2.75,
      ra: 154.8, dec: 21.4,
      epoch: Date.parse('2002-11-19T10:46Z'), source: 'leonids-2002', observer: sites.kittPeak },
  } },
  { label: 'Storm forecasts', labelZh: '流星暴预测',
    shortLabel: 'Forecasts', shortLabelZh: '未来预测', forecast: true, presets: {
    'leonids-2033': { ...leonidFlight, label: '2033 Leonids', labelZh: '2033年 狮子座流星雨', zhr: 1400, r: 2.3,
      ra: 153.8, dec: 21.9,
      epoch: Date.parse('2033-11-17T22:56Z'), source: 'leonids-forecast', observer: sites.hanle },
    'leonids-2034': { ...leonidFlight, label: '2034 Leonids', labelZh: '2034年 狮子座流星雨', zhr: 1400, r: 2.4,
      ra: 153.8, dec: 21.9,
      epoch: Date.parse('2034-11-18T03:30Z'), source: 'leonids-forecast', observer: sites.sahara },
    'leonids-2034-nov19': { ...leonidFlight, label: '2034 Leonids', labelZh: '2034年 狮子座流星雨', alternativeForecast: true, zhr: 1500, r: 2.1,
      ra: 154.5, dec: 21.5,
      epoch: Date.parse('2034-11-19T05:46Z'), source: 'leonids-2034-nov19', observer: sites.laPalma },
    'leonids-2094': { ...leonidFlight, label: '2094 Leonids', labelZh: '2094年 狮子座流星雨', zhr: 1350, r: 2.1,
      ra: 155.1, dec: 21.3,
      epoch: Date.parse('2094-11-20T11:43Z'), source: 'leonids-2094', observer: sites.kittPeak },
    'draconids-2098': { ...draconidFlight, label: '2098 Draconids', labelZh: '2098年 天龙座流星雨', zhr: 1750,
      ra: 263, dec: 56, r: 2.6, speed: 23.5,
      epoch: Date.parse('2098-10-05T04:20Z'), source: 'draconids-forecast', observer: sites.flagstaff },
  } },
];

export const defaultPreset = 'leonids-1966';
