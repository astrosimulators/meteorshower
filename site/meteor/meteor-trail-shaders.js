// SPDX-License-Identifier: AGPL-3.0-only
// Moving wake. The resolved head and unfinished tip use the same light profile.
import { recordsPerRow, trailField, trailTexels } from './meteor-gpu-layout.js';
import { trainEmission } from './train-emission.js';
import { observerShader } from './meteor-observer.js';
import { emission } from '../sky/meteor-optics.js';
import { promptDuration, streak } from './meteor-light.js';
import { cameraProjection, coverage, shaderPair } from './meteor-span-shader.js';
import { glslFloat } from '../webgl-program.js';

const trailVertex = cameraProjection + `
vec4 sampleAt(int texel) {
  return texelFetch(samples, ivec2(record.x * ${trailTexels} + texel, record.y), 0);
}

${emission}
${observerShader}
out highp vec3 glowColor;
out highp vec3 coreColor;
out highp vec3 wakeColorValue;
out highp vec3 wakeHalo;
out highp float wakeWidth;
flat out highp vec2 spanAge;

float opacity(float alpha) { return clamp(alpha, 0.0, 1.0) * smoothstep(${glslFloat(streak.cutoff)}, ${glslFloat(streak.fullAlpha)}, alpha); }

void main() {
  record = directRecord();
  vec4 first = sampleAt(${trailField.position});
  vec4 colors = sampleAt(${trailField.colors});
  float lag = instance.y - first.w;
  float duration = colors.z;
  if (lag < 0.0 || lag >= duration) { hide(); return; }
  float tail = 1.0 - smoothstep(duration * 0.72, duration, lag);
  float wake = colors.w * tail * exp(-lag * ${glslFloat(streak.decay)} / duration);
  bool prompt = lag < ${glslFloat(streak.fadeEnd)};
  if (!prompt && wake <= ${glslFloat(streak.cutoff)}) { hide(); return; }
  vec4 light = sampleAt(${trailField.light});
  // The last endpoint in each row connects to column zero of the
  // following row. An allocation always includes the final point.
  int next = int(instance.x) + 1;
  record = ivec2(next % ${recordsPerRow}, next / ${recordsPerRow});
  vec4 last = sampleAt(${trailField.position});
  vec3 mid = first.xyz + last.xyz;
  float penalty = skyOffset(apparentDirection(mid));
  spanAge = vec2(lag, light.x);
  // A cooled wake is independent of the moving head's visibility.
  glowColor = coreColor = vec3(0.0);
  float halo = 0.0, core = 0.0;
  if (prompt) {
    float gain = targetGain(penalty, 0.0);
    float exposure = (1.0 - exp(-${glslFloat(streak.exposure)} * sqrt(${glslFloat(streak.gain)} * light.w * gain))) * light.z;
    exposure *= pointVisibility(light.w, penalty) * instance.z;
    halo = opacity(exposure * mix(${glslFloat(streak.haloMin)}, ${glslFloat(streak.haloMax)}, clamp(light.y / ${glslFloat(streak.haloStops)}, 0.0, 1.0)));
    core = opacity(exposure);
    if (max(halo, core) <= 0.0 && wake <= ${glslFloat(streak.cutoff)}) { hide(); return; }
    vec3 velocity = (normalize(last.xyz) - normalize(first.xyz)) / light.x;
    float chroma = movingChroma(light.w, velocity, gain);
    vec3 tint = pointTint(unpackColor(colors.x));
    float retention = 1.0 - ${glslFloat(streak.coreClip)} * smoothstep(0.0, ${glslFloat(streak.coreStops)}, light.y);
    glowColor = retainColor(tint, chroma) * exposureLight(halo);
    coreColor = retainColor(tint, chroma * retention) * exposureLight(core);
  }
  float width = ${glslFloat(streak.width)} * sqrt(light.z);
  float sigma = ${2 * trainEmission.initialSigma} / length(mid);
  float gain = targetGain(penalty, sizeRow(sigma));
  float chroma = wakeChroma(light.w * wake, gain);
  // The worker has already applied wavelength-dependent transmission.
  vec3 cooling = gain * retainColor(pointTint(unpackColor(colors.y)), chroma);
  wakeColorValue = cooling * exposureLight(opacity(wake));
  wakeHalo = cooling * exposureLight(opacity(wake * 0.24));
  wakeWidth = width * sqrt(tail);
  place(project(first.xyz), project(last.xyz), width * ${glslFloat(streak.haloWidth)}, width, vec2(0.0));
}
`;

const trailFragment = coverage + `
in vec3 glowColor;
in vec3 coreColor;
in vec3 wakeColorValue;
in vec3 wakeHalo;
in float wakeWidth;
flat in highp vec2 spanAge;
void main() {
  float along = interval(offset.x, 0.0, stroke.x);
  vec3 prompt = glowColor * crossSection(stroke.z, 0.0)
    + coreColor * crossSection(stroke.w, 0.0);
  vec3 wake = wakeHalo * crossSection(wakeWidth * 2.1, 0.0)
    + wakeColorValue * crossSection(wakeWidth, 0.0);
  // Clamp the antialiasing pad to the endpoints, even for subpixel spans.
  // The prompt tint fades continuously across solver samples.
  float localAge = spanAge.x + spanAge.y * (1.0 - clamp(offset.x / max(stroke.x, 1e-6), 0.0, 1.0));
  float cooled = smoothstep(${glslFloat(promptDuration)}, ${glslFloat(streak.fadeEnd)}, localAge);
  fragmentColor = vec4(along * mix(prompt, wake, cooled), 0.0);
}
`;

export const trailShader = shaderPair('', trailVertex, trailFragment);
