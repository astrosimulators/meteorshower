// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exposureSamples } from '../exposure-samples.mjs';

async function measureExposure(source, levels) {
  const { createProgram } = await import('./webgl-program.js');
  const { createRenderTarget } = await import('./webgl-target.js');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
    throw Error('HDR test requires a renderable floating-point texture');
  const target = createRenderTarget(gl, gl.RGBA16F);
  const program = createProgram(gl, `#version 300 es
    void main() { gl_Position = vec4(0,0,0,1); gl_PointSize = 1.0; }`, `#version 300 es
    precision highp float;
    ${source}
    uniform float y;
    out vec4 color;
    void main() {
      color = vec4(expose_surface(vec3(y), 0.0).r, expose_surface(vec3(y), 0.5).g,
                   expose_surface(vec3(y), 1.0).b, 1.0);
    }`);
  target.bind();
  gl.useProgram(program);
  gl.uniform3f(gl.getUniformLocation(program, 'u_meter'), 0, .4, 1);
  const values = levels.map(y => {
    gl.uniform1f(gl.getUniformLocation(program, 'y'), y);
    gl.drawArrays(gl.POINTS, 0, 1);
    const pixel = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    return Array.from(pixel.slice(0, 3));
  });
  target.dispose();
  gl.deleteProgram(program);
  if (gl.getError()) throw Error('Surface exposure readback failed');
  return values;
}

export async function checkSurfaceExposure(evaluate) {
  const source = readFileSync(new URL('../../engine/data/shaders/surface_exposure.glsl', import.meta.url), 'utf8');
  const levels = exposureSamples.map(row => row[0]);
  const values = await evaluate(`(${measureExposure})(${JSON.stringify(source)}, ${JSON.stringify(levels)})`);
  exposureSamples.forEach(([y, ...expected], i) => expected.forEach((x, j) => {
    assert(Math.abs(values[i][j] / x - 1) < .001, 'Surface exposure drift at ' + y + ' cd/m²');
  }));
}
