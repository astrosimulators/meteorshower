// SPDX-License-Identifier: AGPL-3.0-only
import { visualLimit, visualMagnitudeLimit } from './photometry.js';
import { clamp } from '../math.js';
import { brightestPossibleMagnitude } from '../meteor/meteor-environment.js';
import { buildCountedMagnitudes, buildMeteorField, countedFraction, observedRate } from '../meteor/meteor-sampling.js';

export const altitudeOf = ([x, y, z]) => Math.asin(clamp(z / Math.hypot(x, y, z), -1, 1));

export function createObservingConditions() {
  let meteorField;
  let referenceMagnitudes;
  let magnitudeDistribution;

  return function calculate({ radiant, luminance, preset, zhr, elevation, horizonZ = 0, atmosphere, display }) {
    const altitude = altitudeOf(radiant);
    const radiantAzimuth = Math.atan2(radiant[1], radiant[0]);
    const limit = display.limitingMagnitude;
    const limitingMagnitude = limit === 'auto' ? visualMagnitudeLimit(luminance) : Number(limit);
    const { r, speed, speedCeiling, maximumMass, targetAltitude } = preset;
    if (!meteorField || meteorField.elevation !== elevation || meteorField.horizonZ !== horizonZ
        || meteorField.population !== r
        || meteorField.radiantAltitude !== altitude || meteorField.layer !== targetAltitude) {
      meteorField = buildMeteorField(elevation, r, altitude, targetAltitude, horizonZ);
    }
    const magnitudeBin = Math.round(limitingMagnitude * 20) / 20;
    const brightest = brightestPossibleMagnitude(speed, maximumMass, elevation, speedCeiling);
    if (!referenceMagnitudes || referenceMagnitudes.population !== r || referenceMagnitudes.brightest !== brightest) {
      referenceMagnitudes = buildCountedMagnitudes(visualLimit, r, brightest);
    }
    if (!magnitudeDistribution || magnitudeDistribution.limit !== magnitudeBin
        || magnitudeDistribution.population !== r || magnitudeDistribution.brightest !== brightest) {
      magnitudeDistribution = magnitudeBin === visualLimit ? referenceMagnitudes : buildCountedMagnitudes(magnitudeBin, r, brightest);
    }
    const skyRate = observedRate(zhr, meteorField, countedFraction(magnitudeDistribution, referenceMagnitudes));
    return { radiant, altitude, radiantAzimuth,
      rate: skyRate / 3600, field: meteorField,
      flight: { atmosphere, radiant, stream: preset.stream, entry: speed, speedCeiling, maximumMass, elevation, horizonZ,
        distribution: magnitudeDistribution, showTrains: display.showTrains } };
  };
}
