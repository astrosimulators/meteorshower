// SPDX-License-Identifier: AGPL-3.0-only
import { columnModel } from './column-shader.js';
import { trainCoreWidth, trainDisplay } from './train-display.js';
import {
  diffusionScale, trainField, endpointTexels, driftScale, driftBias, pulseScale, windBase,
} from './meteor-gpu-layout.js';
import { trainEmission, wingExtension } from './train-emission.js';
import { afterglow } from './afterglow-shader.js';
import { trainSpectra } from './train-spectra.js';
import { packetTime } from './train-atmosphere.js';
import { observerSigma } from './train-photometry.js';
import { observerShader } from './meteor-observer.js';
import { emission } from '../sky/meteor-optics.js';
import { cameraProjection, coverage, shaderPair } from './meteor-span-shader.js';
import { glslFloat } from '../webgl-program.js';

export const freshSpanAge = 0.18;

// Cover the optically thin column with a normalized finite-line kernel.
// Its variance includes diffusion, the optical PSF and the pixel footprint.
const trainGeometry = `
  vec2 p = project(startPoint);
  vec2 q = project(endPoint);
#ifdef BAKE_TRAINS
  vec3 centre = normalize(startPoint + endPoint);
  float angularScale = pixelsPerRadian / (1.0 + centre.z);
  float scale = angularScale / cameraPixelsPerRadian;
#else
  vec2 radius = (clamp((p + q) * 0.5 / viewSize, 0.0, 1.0) - 0.5) / lens;
  float angularScale = pixelsPerRadian * (1.0 + dot(radius, radius));
  const float scale = 1.0;
#endif
  float sigma = radiusKm / rangeKm;
  float spread = sigma * angularScale;
  // The calibrated prompt source follows quiet diffusion. The wider
  // turbulent column has its own normalized footprint from the outset.
  const float base = ${glslFloat(trainEmission.initialSigma)};
  float core = sqrt(base * base + 2.0 * ${glslFloat(trainEmission.quietDiffusion)} * elapsed) * angularScale / rangeKm;
  float width = length(vec2(${glslFloat(trainCoreWidth)} * scale, 2.355 * core));
  float support = sqrt(7.0 * (spread * spread + 0.09 * scale * scale + pixel * pixel / 12.0));
  float rim = rimOffset(elapsed) * angularScale / rangeKm;
  float extent = ${glslFloat(1 + wingExtension)} * support + rim + 0.25 * length(q - p);
  if (outsideView(p, q, max(width * 1.05 + pixel, extent))) { hide(); return; }
`;

const trainVertex = cameraProjection + `
#ifdef RESIDENT_TRAINS
const int header = 1;
#else
const int header = 0;
#endif
vec4 endpoint(int side, int field) {
  return texelFetch(samples, ivec2(header + (record.x + side) * ${endpointTexels} + field, record.y), 0);
}

${emission}
${observerShader}
uniform float pixelsPerRadian;
uniform float tipRate;
flat out vec2 lineLight;
flat out vec4 column;
flat out vec4 shape;
flat out vec3 lineRadiance;
flat out vec3 columnRadiance;
#ifdef BAKE_TRAINS
uniform float cameraPixelsPerRadian;
#endif

float rise(float elapsed, float time) { return 1.0 - exp(-max(0.0, elapsed) / time); }
// Numerical taper at the atlas culling bound, unrelated to eye sensitivity.
float cutoffFade(float strength) {
  return smoothstep(${glslFloat(trainDisplay.cutoff)}, ${glslFloat(trainDisplay.fullAlpha)}, strength);
}
float opacity(float alpha) { return alpha * cutoffFade(alpha); }

${columnModel}
${trainSpectra}
${afterglow}

// Decode once per knot. A partial span must interpolate velocities, not
// packed integers or displaced positions, so its new tip has zero drift.
struct Wind { vec3 drift; vec3 pulse; };
Wind unpackWind(vec3 code) {
  const float base = ${glslFloat(windBase)};
  vec3 drift = (floor(code / base) - ${glslFloat(driftBias)}) / ${glslFloat(driftScale)};
  vec3 pulse = (mod(code, base) - base * 0.5) / ${glslFloat(pulseScale)};
  return Wind(drift, pulse);
}
vec3 advect(vec3 point, Wind wind, float t) {
  const float tau = ${glslFloat(packetTime)};
  return point + t * (wind.drift + wind.pulse * (tau / (tau + t)));
}
Wind interpolateWind(Wind a, Wind b, float f) {
  return Wind(mix(a.drift, b.drift, f), mix(a.pulse, b.pulse, f));
}

// Estimate a common tangent from adjacent displaced endpoints. Only the
// transverse component is needed to round the centre line inside a span.
vec2 neighbour(int side, float age) {
  vec4 point = endpoint(side, ${trainField.position});
  return project(advect(point.xyz, unpackWind(endpoint(side, ${trainField.wind}).xyz), max(0.0, age - point.w)));
}
float slope(vec2 axis, vec2 adjacent) {
  float distance = length(adjacent);
  if (distance < 1e-5) return 0.0;
  vec2 normal = vec2(-axis.y, axis.x);
  return dot(normal, adjacent) / max(distance, distance + dot(axis, adjacent));
}

void main() {
#ifdef BAKE_TRAINS
  record = ivec2(gl_InstanceID % atlasColumns, atlasStart + gl_InstanceID / atlasColumns);
#else
  record = directRecord();
#endif
#ifdef RESIDENT_TRAINS
  vec4 metadata = texelFetch(samples, ivec2(0, record.y), 0);
#endif
#ifdef BAKE_TRAINS
  float age = bakeTime - metadata.x;
  if (metadata.w == 0.0 || metadata.x > birthCutoff || age >= metadata.z ||
      record.x >= int(metadata.y)) { hide(); return; }
#else
  float age = instance.y;
#endif
  vec4 a = endpoint(0, ${trainField.position});
  vec4 b = endpoint(1, ${trainField.position});
  vec4 windA = endpoint(0, ${trainField.wind});
  vec4 windB = endpoint(1, ${trainField.wind});
#ifdef RESIDENT_TRAINS
  // The live atlas repeats duration at each endpoint. Resident rows
  // store duration once and use windA.w for the individual span expiry.
  if (age >= windA.w) { hide(); return; }
  float duration = metadata.w;
#else
  float duration = windA.w;
#endif
  float start = max(a.w, age - duration);
#ifdef RESIDENT_TRAINS
  float left = start;
  float right = b.w;
#else
  float end = min(b.w, age);
  float fine = min(end, age - ${glslFloat(freshSpanAge)});
  float left = instance.z < 0.0 ? start : max(start, fine) + instance.z / tipRate;
  float right = instance.z < 0.0 ? fine : min(end, left + 1.0 / tipRate);
#endif
  if (left >= right) { hide(); return; }
  float mid = (left + right) * 0.5;
  float elapsed = age - mid;
  float fraction = (mid - a.w) / (b.w - a.w);
  vec2 fractions = (vec2(left, right) - a.w) / (b.w - a.w);
  Wind va = unpackWind(windA.xyz), vb = unpackWind(windB.xyz);
  vec3 startPoint = advect(mix(a.xyz, b.xyz, fractions.x), interpolateWind(va, vb, fractions.x), age - left);
  vec3 endPoint = advect(mix(a.xyz, b.xyz, fractions.y), interpolateWind(va, vb, fractions.y), age - right);
  if (elapsed <= 0.0) { hide(); return; }
  vec4 mixingA = endpoint(0, ${trainField.mixing});
  vec4 mixingB = endpoint(1, ${trainField.mixing});
  vec2 packedMix = vec2(mixingA.y, mixingB.y);
  vec2 diffusion = floor(packedMix / 256.0) / ${glslFloat(diffusionScale)};
  float rangeKm = length(0.5 * (startPoint + endPoint));
  vec3 state = mix(unpackColor(mixingA.z), unpackColor(mixingB.z), fraction);
  float localDiffusion = mix(diffusion.x, diffusion.y, fraction);
  float exchange, mixed;
  float radiusKm = physicalSpread(state.x, localDiffusion, elapsed, exchange, mixed);
#ifndef RESIDENT_TRAINS
${trainGeometry}
#endif
  // The cache admits only trains whose prompt lines have faded. Persistent
  // emission is driven by deposited mass, independent of the head's flux.
  float height = 0.5 * (startPoint.z + endPoint.z) / rangeKm;
  float columnX = spectralColumn(height);
  float prompt = 0.0;
#ifndef BAKE_TRAINS
  LineSample sampleLine = LineSample(vec3(0.0), 0.0, 0.0);
  float penalty = 0.0, lineGain = 0.0, centralContrast = 0.0;
  if (elapsed < ${glslFloat(trainEmission.promptEnd)}) {
    penalty = skyOffset(apparentDirection(startPoint + endPoint));
    lineGain = targetGain(penalty, sizeRow(${glslFloat(observerSigma)}));
    sampleLine = promptLines(endpoint(0, ${trainField.emission}), endpoint(1, ${trainField.emission}),
      vec2(mixingA.w, mixingB.w), fraction, elapsed, columnX);
    prompt = sampleLine.strength * lineGain;
  }
#endif
  // Interpolate the two inventories, not yield and mass independently.
  float vapor = mix(mixingA.x, mixingB.x, fraction);
  float depleted = 0.0;
  vec2 sources = vec2(0.0);
  if (vapor > 0.0) {
    vec2 charge = mod(packedMix, 256.0) / 255.0;
    vec2 plasma = vec2(mixingA.x, mixingB.x) * charge * charge;
    sources = columnSources(vapor, mix(plasma.x, plasma.y, fraction), radiusKm * radiusKm,
      localDiffusion, exchange, state.yz, elapsed, duration, depleted);
  }
  float fade = smoothstep(0.0, min(0.4, duration * 0.1), duration - elapsed);
  float line = min(1.0, prompt) * fade;
  sources *= fade;
  float columnSignal = sources.x + sources.y;
  if (line <= ${glslFloat(trainDisplay.cutoff)} && columnSignal <= ${glslFloat(trainDisplay.cutoff)}) { hide(); return; }
#ifdef RESIDENT_TRAINS
${trainGeometry}
#endif
#ifdef BAKE_TRAINS
  sizeIndex = 0.0;
#endif
  lineRadiance = vec3(0.0);
  lineLight = vec2(0.0);
#ifndef BAKE_TRAINS
  if (line > ${glslFloat(trainDisplay.cutoff)}) {
    // Projection and extinction are already included in the received light.
    centralContrast = sampleLine.meanLight * lineGain;
    float alpha = opacity(line);
    float normalizedSpread = core / 1.25;
    float narrow = inversesqrt(1.0 + normalizedSpread * normalizedSpread);
    lineLight = vec2(opacity(alpha * 0.12 * narrow), opacity(alpha * 0.86 * narrow)) / alpha;
    lineRadiance = sampleLine.tint * (${glslFloat(trainDisplay.lineLuminance)} * exposureLight(alpha));
  }
#endif
  // Preserve the existing two-channel light envelope. Compute hue from
  // the source ratio before the nonlinear calibration of total luminance.
  float rimContrast = 0.0;
  float power = 0.0;
  columnRadiance = vec3(0.0);
  if (columnSignal > ${glslFloat(trainDisplay.cutoff)}) {
    // Relative charge yield already controls the two spectra through
    // their separate light curves. Apply a single photometric scale.
    const float columnY = ${glslFloat(trainDisplay.columnLuminance)};
    ColumnBeam beam = columnBeam(columnX);
    float totalY = columnY * (exposureLight(sources.x) + exposureLight(sources.y));
    vec2 energy = sources * (totalY / columnSignal);
    vec3 chemical = beam.chemistry * sources.y;
    vec3 received = beam.plasma * sources.x + chemical;
    float receivedY = luminance(received);
    rimContrast = depleted * luminance(chemical) / max(receivedY, 1e-12);
    columnRadiance = received * (totalY / columnSignal);
    // Estimate the central aperture before rasterization. In a long
    // transverse column, path per angular sample grows linearly with
    // range. Convolution with a Gaussian aperture dilutes broad trains.
    float row = sizeRow(sigma);
    float footprint = rangeKm * ${glslFloat(observerSigma)};
    float dilution = (100.0 * ${glslFloat(observerSigma)}) * inversesqrt(
      footprint * footprint + radiusKm * radiusKm);
    float signal = receivedY * dilution;
    float taper = cutoffFade(columnSignal);
#ifdef BAKE_TRAINS
    // Two spectral weights and two energy-weighted moments. The cache
    // is independent of the sky, viewing conditions and observer profile.
    float total = energy.x + energy.y;
    columnRadiance = vec3(energy, total * signal) * taper;
    sizeIndex = total * row * taper;
#else
    if (prompt == 0.0) penalty = skyOffset(apparentDirection(startPoint + endPoint));
    float local = targetGain(penalty, row);
    // The central aperture includes the diluted column. Only the overlapping
    // fraction of the line contributes to recognition in the broader wings.
    float columnContrast = columnDetection(signal, local);
    float overlap = footprint * footprint / (footprint * footprint + radiusKm * radiusKm);
    columnRadiance = observeColumn(columnRadiance, columnContrast + overlap * centralContrast, local) * taper;
    centralContrast += columnContrast;
#endif
    // Convert original emitting length at 100 km to pixel area. The
    // unit-integral kernel redistributes this light at every age.
    float path = length(b.xyz - a.xyz) * (fractions.y - fractions.x);
    const float referenceWidth = ${glslFloat(trainCoreWidth * (0.86 + 0.12 * 2.1))};
    power = referenceWidth * path * angularScale * scale * 100.0 / (rangeKm * rangeKm);
  }
#ifndef BAKE_TRAINS
  if (line > ${glslFloat(trainDisplay.cutoff)})
    lineRadiance = observeLine(lineRadiance, centralContrast, lineGain);
#endif
#if defined(RESIDENT_TRAINS) && !defined(BAKE_TRAINS)
  lineRadiance *= instance.z;
  columnRadiance *= instance.z;
#endif
  // Bend only when a chord is long enough to resolve. Blend smoothly into
  // the straight solution under minification. Same math in all three passes.
  float chord = length(q - p);
  float detail = smoothstep(0.8, 3.0, chord / max(pixel, support * 0.4));
  vec2 tangent = vec2(0.0);
  if (power > 0.0 && detail > 0.0) {
#ifdef RESIDENT_TRAINS
    bool previous = record.x > 0 && endpoint(-1, ${trainField.wind}).w > age;
    bool next = record.x + 1 < int(metadata.y) && windB.w > age;
#else
    // Nonnegative codes index a freshly deposited subspan, which
    // has no complete neighbouring chords in the atlas yet.
    int adjacent = instance.z < 0.0 ? int(-instance.z) - 1 : 0;
    bool previous = (adjacent & 1) != 0;
    bool next = (adjacent & 2) != 0;
#endif
    vec2 axis = (q - p) / chord;
    if (previous) tangent.x = slope(axis, p - neighbour(-1, age));
    if (next) tangent.y = slope(axis, neighbour(2, age) - q);
  }
  vec2 bend = tangent * (chord * detail);
  // Strong mixing washes out the two edges. A sharp fold also makes
  // opposing edges overlap. Taper the separation into these regions.
  vec2 quiet = 1.0 - smoothstep(vec2(${glslFloat(trainEmission.quietDiffusion)}), vec2(${glslFloat(trainEmission.mixedDiffusion)}), diffusion);
  vec2 rims = sqrt(rimContrast) * quiet * (1.0 - smoothstep(vec2(0.14), vec2(0.65), abs(tangent))) * rim;
  // Project the disturbance onto the local transverse axis. Suppress
  // skew for unresolved columns and nearly end-on chords. Cross order
  // follows the north/east/up projection in both the atlas and the view.
  vec3 normal = cross(endPoint - startPoint, startPoint + endPoint);
  float crosswind = dot(0.5 * (va.pulse + vb.pulse), normal) * inversesqrt(max(dot(normal, normal), 1e-10));
  float resolved = detail * spread * sqrt(7.0) / support;
  float disturbed = 1.0 - 0.35 * (quiet.x + quiet.y);
  float bias = clamp(crosswind / 0.020, -1.0, 1.0) * resolved * disturbed * mixed;
  float wallFraction = rimContrast * mix(0.55, 0.95, state.z);
  column = vec4(support, wallFraction, bias, power);
  shape = vec4(bend, rims);
  float arcPad = 0.25 * max(abs(bend.x), abs(bend.y));
  float wing = ${glslFloat(wingExtension)} * abs(bias) * support;
  vec2 bounds = power > 0.0 ? vec2(support, support + wing + max(rims.x, rims.y) + arcPad) : vec2(0.0);
  place(p, q, width * 2.1, width, bounds);
}
`;

const trainFragment = coverage + `
flat in vec2 lineLight;
flat in vec4 column;
flat in vec4 shape;
flat in vec3 lineRadiance;
flat in vec3 columnRadiance;

// Compact, unit-integral quartic kernel. F is its antiderivative.
// Integrate along the segment analytically instead of sampling up to
// sixteen separate blobs. In the end-on limit use the midpoint density.
float density(float u) {
  float v = max(0.0, 1.0 - u * u);
  return 0.9375 * v * v;
}
float integral(float t) {
  float u = clamp(t, -1.0, 1.0);
  return u * (0.9375 + u * u * (-0.625 + 0.1875 * u * u));
}
float columnLight() {
  float support = column.x;
  float x = offset.x / support;
  float t = clamp(offset.x / max(stroke.x, 1e-5), 0.0, 1.0);
  float y = (offset.y - t * (1.0 - t) * mix(shape.x, -shape.y, t)) / support;
  float d = stroke.x / support;
  float along = d < 0.01 ? density(x - 0.5 * d) : (integral(x) - integral(x - d)) / d;
  float rim = mix(shape.z, shape.w, t) / support;
  float walls = mix(density(y + rim), density(y - rim), 0.5 + 0.1 * column.z);
  // The half-widths are W ± skew. Their sum conserves the integral.
  // For this quartic the centroid moves by 5/8 of skew. Recenter it
  // so broadening a wing cannot advect the parcel a second time.
  float interior = inversesqrt(1.0 + rim * rim);
  float skew = ${glslFloat(trainEmission.maxSkew)} * column.z;
  float shifted = (y + 0.625 * skew) * interior;
  float u = shifted / (1.0 + sign(shifted) * skew * interior);
  float across = mix(interior * density(u), walls, column.y);
  return column.w * along * across / (support * support);
}
void main() {
#ifdef BAKE_TRAINS
  fragmentColor = vec4(columnRadiance, sizeIndex) * columnLight();
#else
  float along = interval(offset.x, 0.0, stroke.x);
  float line = along * (lineLight.x * crossSection(stroke.z, 0.0) + lineLight.y * crossSection(stroke.w, 0.0));
  fragmentColor = vec4(lineRadiance * line, 0.0);
  if (column.w > 0.0) fragmentColor.rgb += columnRadiance * columnLight();
#endif
}
`;

const resident = '#define RESIDENT_TRAINS 1\n';
export const directTrainShader = shaderPair('', trainVertex, trainFragment);
export const residentTrainShader = shaderPair(resident, trainVertex, trainFragment);
export const bakeTrainShader = shaderPair(resident + '#define BAKE_TRAINS 1\n', trainVertex, trainFragment);
