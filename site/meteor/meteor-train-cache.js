// SPDX-License-Identifier: AGPL-3.0-only
import { setSkyUniforms, visibilityUniforms } from '../sky/visibility-texture.js';
import { skyProjection } from '../sky/sky-projection.js';
import { contrast, emission } from '../sky/meteor-optics.js';
import { refractionShader } from '../sky/refraction.js';
import { observerShader } from './meteor-observer.js';
import { spectrumUnit, trainSpectra } from './train-spectra.js';
import { createProgram } from '../webgl-program.js';
import { trainCoreWidth } from './train-display.js';
import { rgba } from './meteor-gpu-layout.js';

const bakeSeconds = 2.35;
const exposureAge = 10;
const fadeSeconds = 0.36;
const rowsPerDraw = 160;

const vertex = `#version 300 es
in vec2 corner;
out vec2 screen;
void main() {
  screen = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
out vec4 fragmentColor;
in vec2 screen;
${skyProjection}
${contrast}
${emission}
${trainSpectra}
${observerShader}
${refractionShader}
uniform float refraction;
uniform float cacheScale;

// The cache is indexed by apparent direction. Invert the small bend
// where extinction changes rapidly, only for pixels containing light.
ColumnBeam beamAt(vec3 sky) {
  float z = sky.z;
  if (refraction > 0.0) {
    z -= refractSky(sky, refraction).z - sky.z;
    if (z < 0.1) {
      // Preserve the recovered sine. Re-normalizing with the apparent
      // horizontal components biases the most strongly refracted paths.
      int steps = z < 0.01 ? 4 : 1;
      for (int i = 0; i < steps; i++) {
        vec3 ray = vec3(sqrt(max(0.0, 1.0-z*z)), 0.0, z);
        z += sky.z - refractSky(ray, refraction).z;
      }
    }
  }
  return columnBeam(spectralColumn(z));
}

vec3 visibleLight(vec4 ink, ColumnBeam beam, float penalty) {
  float total = ink.x + ink.y;
  if (total <= 0.0) return vec3(0.0);
  float gain = targetGain(penalty, ink.w / total);
  float contrast = columnDetection(ink.z / total, gain);
  vec3 light = ink.x * beam.plasma + ink.y * beam.chemistry;
  return observeColumn(light, contrast, gain);
}
uniform highp sampler2D previous;
uniform highp sampler2D current;
uniform float fade;
uniform bool hasPrevious;
void main() {
  vec3 sky = skyDirection(screen);
  vec2 uv = 0.5 + 0.5 * cacheScale * sky.xy / max(1e-6, 1.0 + sky.z);
  if (dot(uv-0.5, uv-0.5) > 0.25) discard;
  vec4 previousInk = hasPrevious ? texture(previous, uv) : vec4(0.0);
  vec4 ink = texture(current, uv);
  if (dot(previousInk.xy + ink.xy, vec2(1.0)) == 0.0) discard;
  float penalty = skyOffset(sky);
  ColumnBeam beam = beamAt(sky);
  vec3 before = visibleLight(previousInk, beam, penalty);
  vec3 after = visibleLight(ink, beam, penalty);
  fragmentColor = vec4(mix(before, after, fade), 0.0);
}`;

// The two source weights add linearly. Recognition signal and angular
// size use energy-weighted means where the finite cache footprint overlaps.
export class TrainCache {
  bytes = 0;

  constructor(gl) {
    this.gl = gl;
    this.program = createProgram(gl, vertex, fragment);
    this.corner = gl.getAttribLocation(this.program, 'corner');
    this.uniforms = Object.fromEntries(['cameraRotation', 'lens', 'previous', 'current', 'fade', 'hasPrevious',
      ...visibilityUniforms, 'refraction', 'cacheScale', 'columnTable']
      .map(key => [key, gl.getUniformLocation(this.program, key)]));
    this.size = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    this.enabled = false;
    this.previous = null;
    this.current = null;
    this.work = null;
    this.pool = [];
  }

  #surface() {
    if (this.pool.length) return this.pool.pop();
    const { gl, size } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('Mature train cache framebuffer is incomplete');
    // One RGBA16F level. Pooled snapshots keep their storage until clear().
    this.bytes += size * size * rgba * 2;
    return { texture, framebuffer, cutoff: -Infinity };
  }

  invalidate() {
    // Keep the allocated textures during a light-pollution slider drag.
    // Drop the in-progress snapshot as well as both sides of a crossfade.
    for (const surface of [this.previous, this.current, this.work?.surface]) {
      if (surface) this.pool.push(surface);
    }
    this.current = this.previous = this.work = null;
  }

  clear() {
    this.invalidate();
    for (const surface of this.pool) {
      this.gl.deleteTexture(surface.texture);
      this.gl.deleteFramebuffer(surface.framebuffer);
    }
    this.pool.length = 0;
    this.bytes = 0;
    this.enabled = false;
  }

  // Count both CPU traversal and GPU geometry. Long, slow flights can
  // saturate the geometry budget well before the list gets large.
  plan(trains, spans, camera, dpr, time) {
    const { pixelsPerRadian, detail: { trainTexel }, visibility: { horizonZ } } = camera;
    // Map the observer's tangent circle to the edge of the existing
    // stereographic atlas. No resolution loss from a fixed worst-case pad.
    const scale = Math.sqrt((1 + horizonZ) / (1 - horizonZ));
    if (this.scale !== scale) {
      this.invalidate();
      this.scale = scale;
    }
    const load = Math.max(trains / 5000, spans / 40000);
    // The zenith is the coarsest part of the stereographic texture. Use
    // it only if one texel fits within the larger of a display pixel and
    // the optical core at view centre. Under sustained rendering pressure
    // the renderer can reuse a slightly coarser mature snapshot.
    const texel = 4 * pixelsPerRadian / (this.size * scale);
    const resolution = Math.max(1 / dpr, trainCoreWidth, trainTexel);
    const useLayer = load >= (this.enabled ? 0.75 : 1)
      && texel <= resolution * (this.enabled ? 1.1 : 1);
    // Zoom needs full geometry immediately. Keep the wide snapshot current
    // for one refresh cycle so a pinch back out does not restart the bake.
    if (useLayer) {
      this.lastWide = time;
      this.wideScale = pixelsPerRadian;
    } else if (this.updating && (load < 0.75 || time - this.lastWide >= bakeSeconds + fadeSeconds)) {
      this.clear();
    }
    this.enabled = useLayer;
    return useLayer ? this.directCutoff : -Infinity;
  }

  get updating() { return this.enabled || !!this.work || !!this.current; }
  get visible() { return this.enabled && !!this.current; }

  update(time, camera, store, firstUnbaked, render) {
    if (!this.updating) return;
    const { gl, size } = this;
    if (this.current && time - this.current.finished >= fadeSeconds) {
      this.current.finishedCutoff = this.current.cutoff;
      if (this.previous) this.pool.push(this.previous);
      this.previous = null;
    }
    if (!this.work && (!this.current || time - this.current.finished >= fadeSeconds)) {
      const surface = this.#surface();
      const pages = store.pages.slice();
      this.work = { surface, time, lastTime: time, cutoff: Math.min(time - exposureAge, firstUnbaked - 0.001),
        refraction: camera.refraction,
        pixelScale: this.wideScale, pages, pageIndex: 0, row: 0,
        capacities: pages.map(page => page.allocated),
        totalRows: pages.reduce((sum, page) => sum + page.allocated, 0) };
      gl.bindFramebuffer(gl.FRAMEBUFFER, surface.framebuffer);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const work = this.work;
    if (!work) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, work.surface.framebuffer);
    gl.viewport(0, 0, size, size);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    // Pace snapshots by simulation time. Do not try to catch up an
    // entire bake in a single frame after a long stall.
    const elapsed = Math.min(1 / 30, Math.max(1 / 60, time - work.lastTime));
    work.lastTime = time;
    let left = Math.max(rowsPerDraw, Math.ceil(work.totalRows * elapsed / bakeSeconds));
    while (left > 0 && work.pageIndex < work.pages.length) {
      const page = work.pages[work.pageIndex];
      const rows = work.capacities[work.pageIndex];
      const count = Math.min(left, rows - work.row);
      if (count > 0) render(work, page, work.row, count);
      work.row += count;
      left -= count;
      if (work.row >= rows) {
        work.pageIndex++;
        work.row = 0;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (work.pageIndex >= work.pages.length) {
      this.previous = this.current;
      this.current = work.surface;
      this.current.finished = time;
      this.current.cutoff = work.cutoff;
      this.current.finishedCutoff = -Infinity;
      this.work = null;
    }
  }

  dispose() {
    this.clear();
    this.gl.deleteProgram(this.program);
  }

  blend(time) {
    return Math.min(1, (time - this.current.finished) / fadeSeconds);
  }

  get directCutoff() { return this.previous?.cutoff ?? this.current?.finishedCutoff ?? -Infinity; }

  weight(birth, time) {
    if (!this.visible || birth > this.current.cutoff) return 1;
    if (birth <= this.directCutoff) return 0;
    return 1 - this.blend(time);
  }

  draw(corners, camera, time) {
    if (!this.visible) return;
    const { gl, program, uniforms: u, corner } = this;
    gl.useProgram(program);
    gl.uniformMatrix3fv(u.cameraRotation, false, camera.rotation);
    gl.uniform2f(u.lens, camera.x, camera.y);
    setSkyUniforms(gl, u, camera.visibility);
    gl.uniform1i(u.columnTable, spectrumUnit);
    gl.uniform1f(u.refraction, camera.refraction);
    gl.uniform1f(u.cacheScale, this.scale);
    gl.uniform1i(u.previous, 0);
    gl.uniform1i(u.current, 1);
    gl.uniform1f(u.fade, this.blend(time));
    gl.uniform1i(u.hasPrevious, Number(Boolean(this.previous)));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, (this.previous ?? this.current).texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.current.texture);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(corner);
    gl.activeTexture(gl.TEXTURE0);
  }
}
