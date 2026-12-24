// SPDX-License-Identifier: AGPL-3.0-only
import { siteZenith, visibleRadiantHeight } from './observing.js';
import { candidateSites } from './observing-sites.js';
import { peakLuminances } from './night-light.js';
import { visualLimit, visualMagnitudeLimit } from './photometry.js';

// At the same intrinsic peak, invert the visual ZHR correction. Use the
// unedited population index and natural sky so user settings, camera and
// edits cannot change the recommendation for a given return.
export function recommendedSite(engine, peak, populationIndex) {
  const candidates = candidateSites.map(site => ({
    site, height: visibleRadiantHeight(peak.geometry, siteZenith(site)),
  })).filter(candidate => candidate.height > 0);
  if (!candidates.length) throw Error('No observing site covers the peak');
  const light = peakLuminances(engine, peak.date, candidates.map(candidate => candidate.site));
  let best;
  let highest = -1;
  candidates.forEach(({ site, height }, i) => {
    const score = height * populationIndex ** (visualMagnitudeLimit(light[i]) - visualLimit);
    if (score > highest) {
      highest = score;
      best = site;
    }
  });
  return best;
}
