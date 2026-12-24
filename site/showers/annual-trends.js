// SPDX-License-Identifier: AGPL-3.0-only
import { annualPresets } from './presets.js';

// Ryabova & Rendtel, eq. 2. The independent variable is the calendar year.
// Only the ratio of modeled encounter counts is used to scale visual ZHR.
function geminidEncounters(year) {
  return 25.93 - 0.056 * year + 2.88e-5 * year ** 2;
}

const trends = {
  geminids(year, referenceZhr) {
    // Use the visual slope (eq. 5) over its observed interval only.
    if (year < 2016) {
      const years = 2016 - Math.max(year, 1985);
      return { kind: 'trend', zhr: referenceZhr - Math.round(1.79 * years) };
    }
    // Hold the modern level through the IMO calendar reference year.
    // Extrapolating stream encounters assumes a constant profile shape.
    const referenceYear = 2026;
    if (year > referenceYear) {
      const growth = geminidEncounters(year) / geminidEncounters(referenceYear);
      return { kind: 'projection', zhr: Math.round(referenceZhr * growth) };
    }
  },
};

// A trend sets the ordinary seasonal maximum. Dated records can replace
// that maximum or add activity above it in annualReturn.
export function annualBaseline(id, year) {
  const zhr = annualPresets[id].zhr;
  return trends[id]?.(year, zhr) ?? { kind: 'annual', zhr };
}
