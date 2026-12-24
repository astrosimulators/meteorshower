// SPDX-License-Identifier: AGPL-3.0-only
import { createProgram } from '../webgl-program.js';
import { refractionShader } from './refraction.js';
import { extinctionAt, extinctionShader, vacuum } from './extinction.js';
import { skyUnit } from './scene-display.js';

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 icrs;
layout(location=1) in vec2 photometry;
uniform float referenceLoss;
uniform mat3 toHorizon;
uniform mat3 toView;
uniform vec2 lens;
uniform float refraction;
uniform float chroma;
out vec3 light;
${refractionShader}
${extinctionShader}

void main() {
  vec3 dir = toHorizon * icrs;
  vec3 beam = beamTransmission(dir.z);
  float direct = beam.g * exp2(1.328771238 * referenceLoss);
  dir = refractSky(dir, refraction);
  vec3 view = toView * dir;
  // Clip away the singular antipodal cap, beyond the maximum normal UI view.
  gl_Position = vec4(2.0*lens*view.xy,0.02,1.0-view.z);
  // The base sky already accounts for the near-isotropic stellar background.
  // Convert only the excess to the simulator's muted diffuse display range.
  float excess = max(0.0, photometry.x - 0.39) * direct;
  float tone = excess*excess/(excess+0.9);
  float brightness = 27.0*tone/(1.0+tone/13.0);
  float warmth = clamp((photometry.y-0.78)*0.105,-0.045,0.08);
  // Preserve the original display luma of the B−V tint as it softens.
  vec3 tint = vec3(1.0+warmth,1.0,1.0-warmth);
  float grey = dot(tint, vec3(0.2126,0.7152,0.0722));
  tint *= beam;
  tint *= grey / dot(tint, vec3(0.2126,0.7152,0.0722));
  light = brightness * mix(vec3(grey), tint, chroma);
}`;
const fragment = `#version 300 es
precision highp float;
uniform highp sampler2D atmosphere;
uniform float exposure;
in vec3 light;
out vec4 color;
void main() {
  // Contrast against the apparent sky (airglow, moonlight, city lights).
  // This threshold is separate from loss along the incoming light path.
  float local = texelFetch(atmosphere,ivec2(gl_FragCoord.xy),0).a;
  vec3 signal = light * (exposure * local * local);
  vec3 code = (20.0 + signal) / 255.0;
  color = vec4(pow((code + 0.055) / 1.055, vec3(2.4)) - 0.006995410187, 1.0);
}`;

// Upload once. A failed WebGL allocation can leave a zero-length buffer
// without throwing, so verify the store here, outside the render loop.
function upload(gl, target, buffer, data) {
  if (!buffer) throw Error('Cannot allocate Milky Way buffer');
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  if (gl.getBufferParameter(target, gl.BUFFER_SIZE) !== data.byteLength) {
    throw Error('Cannot upload Milky Way mesh');
  }
}

export function createGalaxy(engine, { vertices, indices }) {
  const { glContext: gl } = engine;
  const count = indices.length;
  const transforms = new Float32Array(18);
  const program = createProgram(gl, vertex, fragment);
  const uniforms = ['toHorizon', 'toView', 'lens', 'exposure', 'refraction', 'atmosphere', 'extinctionSite', 'referenceLoss', 'chroma'];
  const u = Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(program, name)]));
  const vao = gl.createVertexArray();
  const points = gl.createBuffer();
  const faces = gl.createBuffer();

  function dispose() {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(points);
    gl.deleteBuffer(faces);
    gl.deleteProgram(program);
  }

  try {
    if (!vao) throw Error('Cannot allocate Milky Way vertex array');
    gl.bindVertexArray(vao);
    upload(gl, gl.ARRAY_BUFFER, points, vertices);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    upload(gl, gl.ELEMENT_ARRAY_BUFFER, faces, indices);
    gl.useProgram(program);
    gl.uniform1i(u.atmosphere, skyUnit);
  } catch (error) {
    dispose();
    throw error;
  } finally {
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  return {
    draw(pointer, sx, sy, exposure, refraction, elevation, reference, chroma) {
      // The engine passes two contiguous double-precision matrices.
      const offset = pointer / Float64Array.BYTES_PER_ELEMENT;
      const heap = engine.HEAPF64;
      for (let i = 0; i < transforms.length; i++) transforms[i] = heap[offset + i];
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.useProgram(program);
      gl.uniformMatrix3fv(u.toHorizon, false, transforms, 0, 9);
      gl.uniformMatrix3fv(u.toView, false, transforms, 9, 9);
      gl.uniform1f(u.refraction, refraction);
      gl.uniform2f(u.lens, sx, sy);
      gl.uniform1f(u.exposure, exposure);
      gl.uniform1f(u.chroma, chroma);
      gl.uniform4f(u.extinctionSite, ...(elevation === -1 ? vacuum : extinctionAt(elevation)));
      gl.uniform1f(u.referenceLoss, reference);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    },
    dispose,
  };
}
