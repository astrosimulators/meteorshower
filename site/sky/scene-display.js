// SPDX-License-Identifier: AGPL-3.0-only
import { createHorizon, horizon } from './horizon.js';
import { glare } from './glare.js';
import { fieldTransform } from './field-transform.js';
import { visualObserver } from './appearance.js';
import { createRenderTarget, requireHalfFloatBuffers } from '../webgl-target.js';
import { createProgram } from '../webgl-program.js';

// render_gl.c uses units 0–2 for atlas, normal and shadow maps.
export const skyUnit = 3;

const vertex = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// The whole scene reaches the display gamut here, after optical composition.
const displayColor = `
uniform mat3 adaptation;
uniform float exposure;
// Luminance and chroma have different limits. Roll off scene brightness
// before deciding how much colour fits at that luminance.
float shoulder(float y) {
  const float knee = 0.60, span = 6.0, room = 1.0 - knee;
  if (y <= knee) return y;
  float x = min(1.0, (y - knee) / span);
  float tail = room * (1.0 - x);
  return 1.0 - tail * tail / (room + (span - 2.0 * room) * x);
}

// Travel along the adapted colour direction at fixed Y.
vec3 outputLight(vec3 light) {
  const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
  float y = shoulder(max(0.0, dot(light, weights) * exposure));
  vec3 adapted = adaptation * light;
  // Chromatic adaptation changes color only. Keep the observer's prior
  // lightness estimate and fit the result to gamut along a constant-Y line.
  vec3 delta = adapted * (y / max(1e-8, dot(adapted, weights))) - y;
  float upper = max(max(delta.r, delta.g), max(delta.b, 1e-8));
  float lower = max(max(-delta.r, -delta.g), max(-delta.b, 1e-8));
  float chroma = min(1.0, y / lower);
  float room = 1.0 - y;
  // Four sRGB codes converted to linear light at white (inverse slope).
  const float margin = 4.0 * 2.4 / (255.0 * 1.055);
  float width = min(margin, 0.5 * room);
  float excess = upper * chroma - (room - width);
  if (excess > 0.0) {
    // Unit slope at the join. Keep one of the four codes for rounding.
    // Shrinking the interval with room lets neutral highlights reach white.
    float span = 0.75 * width;
    chroma = (room - width + span * excess / (span + excess)) / upper;
  }
  return clamp(vec3(y) + chroma * delta, 0.0, 1.0);
}
`;

// Merge the atmosphere, disk glare and linear meteor light in the existing
// pre-terrain pass. The destination already holds the disk and point draws.
const composite = `#version 300 es
precision highp float;
uniform highp sampler2D sky;
uniform highp sampler2D overlay;
uniform bool hasOverlay;
uniform int diskCount;
// Each source has a footprint, tint with extended flag and angular response.
uniform vec4 disk[6];
${glare}
${horizon}
out vec4 color;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec3 bg = texelFetch(sky, pixel, 0).rgb;
  // Source alpha removes only direct light already in the destination.
  // Atmospheric path radiance survives, even below the solid Earth limb.
  float coverage = 1.0;
  if (horizonZ > -1.0 || limb.w != 0.0) {
    vec3 ray = skyDirection(gl_FragCoord.xy / vec2(textureSize(sky, 0)));
    float pitch = max(fwidth(ray.z), 1e-9);
    if (horizonZ > -1.0) coverage = clamp(0.5 + (ray.z - horizonZ) / pitch, 0.0, 1.0);
    bg = directSky(bg, ray, pitch);
  }
  color = vec4(bg, 1.0 - coverage);
  if (!hasOverlay && diskCount == 0) return;
  // Direct sources are occulted first. Optical scatter from their visible
  // area can extend across the edge in the observer's image.
  vec3 light = hasOverlay ? texelFetch(overlay, pixel, 0).rgb * coverage : vec3(0.0);
  for (int i = 0; i < diskCount; i++) {
    vec4 src = disk[3 * i];
    vec2 delta = (gl_FragCoord.xy - src.xy) * src.z;
    if (dot(delta, delta) < 1.0) {
      vec4 source = disk[3 * i + 1];
      vec4 response = disk[3 * i + 2];
      // The local stereographic scale converts the footprint to radians.
      float r2 = response.w * dot(delta, delta);
      float gain = response.x + response.y / (1.0 + response.z * r2);
      vec3 core = source.rgb * (1.0 - source.w);
      light += opticalGlare(delta, core, source.rgb) * (src.w * gain);
    }
  }
  color.rgb += light;
}`;

const present = `#version 300 es
precision highp float;
uniform highp sampler2D scene;
out vec4 color;

${displayColor}
void main() {
  vec3 light = outputLight(texelFetch(scene, ivec2(gl_FragCoord.xy), 0).rgb);
  vec3 rgb = mix(12.92 * light, 1.055 * pow(light, vec3(1.0 / 2.4)) - 0.055,
                 step(0.0031308, light));
  float threshold = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(floor(rgb * 255.0 + threshold) / 255.0, 1.0);
}`;

export function createSceneDisplay(gl) {
  const transient = [gl.DEPTH_ATTACHMENT, gl.STENCIL_ATTACHMENT];
  requireHalfFloatBuffers(gl);
  const scene = createRenderTarget(gl, gl.RGBA16F, { depthStencil: true });
  const sky = createRenderTarget(gl, gl.RGBA16F);
  let transform = fieldTransform(visualObserver);
  const combine = createProgram(gl, vertex, composite);
  gl.useProgram(combine);
  gl.uniform1i(gl.getUniformLocation(combine, 'sky'), skyUnit);
  gl.uniform1i(gl.getUniformLocation(combine, 'overlay'), 0);
  const direct = createHorizon(gl, combine);
  const diskCount = gl.getUniformLocation(combine, 'diskCount');
  const disk = gl.getUniformLocation(combine, 'disk');
  const hasOverlay = gl.getUniformLocation(combine, 'hasOverlay');
  const program = createProgram(gl, vertex, present);
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'scene'), 0);
  const exposure = gl.getUniformLocation(program, 'exposure');
  const adaptation = gl.getUniformLocation(program, 'adaptation');
  let gain = 1;

  function bind(unit, texture) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  function fullscreen() {
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    setAppearance(profile) {
      transform = fieldTransform(profile);
      gain = 2 ** profile.sceneStops;
    },
    beginAtmosphere() {
      sky.bind();
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    begin() {
      scene.bind();
      bind(skyUnit, sky.texture);
      gl.activeTexture(gl.TEXTURE0);
    },
    compositeSky(overlay, sources, index = 0, count = 0, ...field) {
      gl.useProgram(combine);
      direct.bind(sources, ...field);
      gl.uniform1i(diskCount, count);
      if (count) gl.uniform4fv(disk, sources, index, 12 * count);
      gl.uniform1i(hasOverlay, Number(!!overlay));
      bind(0, overlay || sky.texture);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      fullscreen();
      bind(1, null);
      bind(0, null);
    },
    present(red = 0, green = 0, blue = 0) {
      bind(skyUnit, null);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, transient);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      bind(0, scene.texture);
      gl.disable(gl.BLEND);
      gl.useProgram(program);
      gl.uniform1f(exposure, gain);
      gl.uniformMatrix3fv(adaptation, false, transform(red, green, blue));
      fullscreen();
      bind(0, null);
    },
    dispose() {
      direct.dispose();
      scene.dispose();
      sky.dispose();
      gl.deleteProgram(combine);
      gl.deleteProgram(program);
    },
  };
}
