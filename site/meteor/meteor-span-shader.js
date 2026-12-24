// SPDX-License-Identifier: AGPL-3.0-only
// Common projection, atlas addressing and antialiased span coverage for
// the flight, direct train, resident train and cache passes.
import { recordsPerRow } from './meteor-gpu-layout.js';
import { refractionShader } from '../sky/refraction.js';
import { contrast, extent } from '../sky/meteor-optics.js';

const shaderVersion = '#version 300 es\n';
export const cameraProjection = `
in vec2 corner;
#ifdef BAKE_TRAINS
uniform float cacheScale;
uniform int atlasStart;
uniform float bakeTime;
uniform float birthCutoff;
uniform int atlasColumns;
#else
in vec3 instance; // Atlas record, age, span duration (flights), tip subdivision, negative neighbourhood code or cache weight (trains).
#endif
uniform highp sampler2D samples;

uniform mat3 cameraRotation;
uniform vec2 lens;
uniform vec2 viewSize;
uniform float refraction;
uniform float pixel;
out highp vec2 offset;
out highp vec4 stroke;
#ifdef BAKE_TRAINS
out highp float sizeIndex;
#endif
${contrast}
${extent}

ivec2 record;

#ifndef BAKE_TRAINS
ivec2 directRecord() {
  int index = int(instance.x);
  return ivec2(index % ${recordsPerRow}, index / ${recordsPerRow});
}
#endif

${refractionShader}
vec3 apparentDirection(vec3 position) {
  return refractSky(normalize(position), refraction);
}

vec2 project(vec3 position) {
  vec3 dir = apparentDirection(position);
#ifdef BAKE_TRAINS
  return viewSize * (0.5 + vec2(0.5, -0.5) * cacheScale * dir.xy / (1.0 + dir.z));
#else
  vec3 view = cameraRotation * dir;
  float divisor = max(1e-7, 1.0 - view.z);
  return viewSize * (0.5 + vec2(1.0, -1.0) * lens * view.xy / divisor);
#endif
}

vec3 unpackColor(float rgb) {
  return mod(floor(rgb / vec3(65536.0, 256.0, 1.0)), 256.0) / 255.0;
}

void hide() { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); }

bool outsideView(vec2 a, vec2 b, float extent) {
  return any(lessThan(max(a, b) + extent, vec2(0.0))) || any(greaterThan(min(a, b) - extent, viewSize));
}

void place(vec2 a, vec2 b, float haloWidth, float coreWidth, vec2 support) {
  vec2 delta = b - a;
  float distance = length(delta);
  vec2 along = distance > 1e-6 ? delta / distance : vec2(1.0, 0.0);
  vec2 across = vec2(-along.y, along.x);
  float coverage = pixel * (abs(along.x) + abs(along.y));
  float pad = max(support.x, pixel);
  float extent = max(support.y, haloWidth * 0.5 + pixel);
  if (outsideView(a, b, max(pad, extent))) { hide(); return; }
  offset = mix(vec2(-pad, -extent), vec2(distance + pad, extent), corner);
  vec2 p = a + offset.x * along + offset.y * across;
  gl_Position = vec4(p / viewSize * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  stroke = vec4(distance, coverage, haloWidth, coreWidth);
}
`;

export const coverage = `
precision highp float;
out vec4 fragmentColor;
in vec2 offset;
in vec4 stroke;
#ifdef BAKE_TRAINS
in float sizeIndex;
#endif

float interval(float position, float a, float b) {
  return clamp((position - a) / stroke.y + 0.5, 0.0, 1.0)
    - clamp((position - b) / stroke.y + 0.5, 0.0, 1.0);
}
float crossSection(float width, float center) {
  return interval(offset.y - center, -width * 0.5, width * 0.5);
}
`;

// Both stages must agree on the payload. Only cache snapshots carry
// spectral weights and observer moments in place of contrast-adjusted RGB.
export function shaderPair(defines, vertex, fragment) {
  const prefix = shaderVersion + defines;
  return [prefix + vertex, prefix + fragment];
}
