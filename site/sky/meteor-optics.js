// SPDX-License-Identifier: AGPL-3.0-only
import { glslFloat } from '../webgl-program.js';
import { contrastRow, curveRow } from './visibility-texture.js';
import { skySide, skyRadius, moonSide, moonRadius, curveSize, curveStart, curveStep, contrastRows, contrastStep,
  minSigma, sigmaStep } from './meteor-visibility.js';

// Profiles are calibrated in excess linear light above this reference sky.
export const reference = 20 / 255;
export const linear = code => code <= 0.04045 ? code / 12.92 : ((code + 0.055) / 1.055) ** 2.4;
const luma = 'vec3(0.2126, 0.7152, 0.0722)';

export const emission = `
float luminance(vec3 light) { return dot(light, ${luma}); }

// Exposure controls luminance independently of source chromaticity.
// Decode the worker's square-root transport exactly once.
float exposureLight(float strength) {
  float code = mix(float(${reference}), 1.0, strength);
  return max(0.0, pow((code + 0.055) / 1.055, 2.4) - ${linear(reference)});
}

vec3 pointTint(vec3 tint) {
  vec3 rgb = tint * tint;
  return rgb / max(1e-12, luminance(rgb));
}

vec3 retainColor(vec3 light, float chroma) {
  return mix(vec3(luminance(light)), light, chroma);
}
`;

export const extent = `
float sizeRow(float sigma) {
  return clamp(1.0 + log2(max(sigma, 1e-10) / ${minSigma}) / ${sigmaStep}, 0.0, ${contrastRows - 1}.0);
}
`;

const skyLookup = `
uniform highp sampler2D visibilityTable;
uniform vec2 moonCenter;

float skyOffset(vec3 dir) {
  vec2 disk = dir.xy / (1.0 + max(-0.5, dir.z));
  vec2 sky = vec2(0.5) + (clamp(disk / ${skyRadius}, -1.0, 1.0) + 1.0) * ${(skySide - 1) / 2}.0;
  vec2 lunar = (disk - moonCenter) / ${moonRadius};
  if (max(abs(lunar.x), abs(lunar.y)) < 1.0)
    sky = vec2(${skySide + 0.5}, 0.5) + (lunar + 1.0) * ${(moonSide - 1) / 2}.0;
  return textureLod(visibilityTable, sky / vec2(textureSize(visibilityTable, 0)), 0.0).r;
}
`;

export const contrast = skyLookup + `
uniform float referenceOffset;

float pointVisibility(float flux, float penalty) {
  if (flux <= 0.0) return 0.0;
  vec2 size = vec2(textureSize(visibilityTable, 0));
  float mag = -2.5 * log2(flux) * ${Math.log10(2)} + penalty;
  float index = clamp((mag - (${glslFloat(curveStart)})) / ${glslFloat(curveStep)}, 0.0, ${glslFloat(curveSize - 1)});
  return textureLod(visibilityTable, (vec2(index, ${glslFloat(curveRow)}) + 0.5) / size, 0.0).r;
}

float targetGain(float offset, float row) {
  float penalty = offset - referenceOffset;
  float column = clamp(penalty / ${contrastStep}, 0.0, ${curveSize - 1}.0);
  vec2 at = vec2(column + 0.5, ${contrastRow + 0.5} + row);
  return textureLod(visibilityTable, at / vec2(textureSize(visibilityTable, 0)), 0.0).r;
}
`;
