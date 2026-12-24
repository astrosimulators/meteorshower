// SPDX-License-Identifier: AGPL-3.0-only
import { glare } from '../sky/glare.js';
import { emission } from '../sky/meteor-optics.js';
import { createRenderTarget, requireHalfFloatBuffers } from '../webgl-target.js';
import { createProgram } from '../webgl-program.js';
import { createMeteorTrailRenderer } from './meteor-trail-webgl.js';

const vertex = `#version 300 es
in vec2 corner;
in vec4 geometry;
in vec4 style;
uniform vec2 viewSize;
uniform float pixel;
out highp vec2 offset;
out highp vec4 shape;
out highp vec3 nearColor;
out highp vec3 farColor;

${emission}
vec3 color(float rgb) {
  return mod(floor(rgb / vec3(65536.0, 256.0, 1.0)), 256.0) / 255.0;
}

void main() {
  vec2 pos;
  if (style.x > 0.0) {
    vec2 delta = geometry.zw - geometry.xy;
    float distance = length(delta);
    vec2 along = delta / max(distance, 0.000001);
    vec2 across = vec2(-along.y, along.x);
    float halfWidth = style.x * 0.5;
    offset = mix(vec2(-pixel, -halfWidth - pixel),
      vec2(distance + pixel, halfWidth + pixel), corner);
    pos = geometry.xy + offset.x * along + offset.y * across;
    shape = vec4(halfWidth, distance, style.y, pixel * (abs(along.x) + abs(along.y)));
    nearColor = retainColor(pointTint(color(style.z)), style.w) * exposureLight(style.y);
    farColor = vec3(0.0);
  } else {
    offset = corner * 2.0 - 1.0;
    pos = geometry.xy + geometry.z * offset;
    shape = vec4(style.x, 0.0, style.y, 0.0);
    nearColor = retainColor(pointTint(color(style.z)), geometry.w) * exposureLight(1.0);
    farColor = retainColor(pointTint(color(style.w)), geometry.w) * exposureLight(1.0);
  }
  gl_Position = vec4(pos / viewSize * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
out vec4 fragmentColor;
in vec2 offset;
in vec4 shape;
in vec3 nearColor;
in vec3 farColor;

${glare}
void main() {
  if (shape.x > 0.0) {
    // Area coverage for a thin, butt-ended stroke. Keep subpixel widths
    // visible and conserve their light as the endpoints move across pixels.
    float edge = shape.w * 0.5;
    float along = clamp((offset.x + edge) / shape.w, 0.0, 1.0)
        - clamp((offset.x - shape.y + edge) / shape.w, 0.0, 1.0);
    float across = clamp((offset.y + shape.x + edge) / shape.w, 0.0, 1.0)
        - clamp((offset.y - shape.x + edge) / shape.w, 0.0, 1.0);
    fragmentColor = vec4(nearColor * (along * across), 0.0);
  } else {
    fragmentColor = vec4(opticalGlare(offset, nearColor, farColor) * shape.z, 0.0);
  }
}`;

export function createMeteorWebGL(gl) {
  // Add the independently adapted sources in linear light.
  requireHalfFloatBuffers(gl);
  const batch = createProgram(gl, vertex, fragment);
  let physicalTrails;
  try {
    physicalTrails = createMeteorTrailRenderer(gl);
  } catch (error) {
    gl.deleteProgram(batch);
    throw error;
  }
  const batchCorner = gl.getAttribLocation(batch, 'corner');
  const geometry = gl.getAttribLocation(batch, 'geometry');
  const style = gl.getAttribLocation(batch, 'style');
  const viewSize = gl.getUniformLocation(batch, 'viewSize');
  const pixel = gl.getUniformLocation(batch, 'pixel');
  const corners = gl.createBuffer();
  const instances = gl.createBuffer();
  const surface = createRenderTarget(gl, gl.RGBA16F);
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  let data = new Float32Array(1024 * 8);
  let length = 0;

  function add(x, y, x2, y2, lineWidth, alpha, near, far) {
    if (length === data.length) {
      const larger = new Float32Array(length * 2);
      larger.set(data);
      data = larger;
    }
    data[length++] = x;
    data[length++] = y;
    data[length++] = x2;
    data[length++] = y2;
    data[length++] = lineWidth;
    data[length++] = alpha;
    data[length++] = near;
    data[length++] = far;
  }

  function bindCorners(index) {
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, 2, gl.FLOAT, false, 0, 0);
  }

  return {
    physicalTrails,
    pointChroma: physicalTrails.pointChroma,
    begin(stormTime, showResidents) {
      length = 0;
      physicalTrails.begin(stormTime, showResidents);
    },
    stroke(x, y, x2, y2, color, alpha, lineWidth, chroma) {
      if ((x === x2 && y === y2) || lineWidth <= 0) return;
      add(x, y, x2, y2, lineWidth, alpha, color, chroma);
    },
    glow(x, y, radius, near, far, strength, chroma) {
      add(x, y, radius, chroma, 0, strength, near, far);
    },
    prepare(viewWidth, viewHeight, scale, camera) {
      physicalTrails.releaseUnused();
      physicalTrails.updateCache(corners, camera);
      const procedural = physicalTrails.hasInstances();
      if (!length && !procedural) return null;
      gl.activeTexture(gl.TEXTURE0);
      surface.bind();

      // Every pixel is sampled during sky composition. Clear the entire
      // target so stale emission cannot reappear on a sparse frame.
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      // The sky pass masks alpha writes on its opaque framebuffer.
      gl.colorMask(true, true, true, true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      if (procedural) physicalTrails.draw(corners, camera, viewWidth, viewHeight, scale);
      if (length) {
        gl.useProgram(batch);
        gl.uniform2f(viewSize, viewWidth, viewHeight);
        gl.uniform1f(pixel, 1 / scale);
        bindCorners(batchCorner);
        gl.bindBuffer(gl.ARRAY_BUFFER, instances);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, length);
        for (const [index, offset] of [[geometry, 0], [style, 16]]) {
          gl.enableVertexAttribArray(index);
          gl.vertexAttribPointer(index, 4, gl.FLOAT, false, 32, offset);
          gl.vertexAttribDivisor(index, 1);
        }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, length / 8);
        for (const index of [geometry, style]) {
          gl.vertexAttribDivisor(index, 0);
          gl.disableVertexAttribArray(index);
        }
        gl.disableVertexAttribArray(batchCorner);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      return surface.texture;
    },
    dispose() {
      physicalTrails.dispose();
      gl.deleteBuffer(corners);
      gl.deleteBuffer(instances);
      surface.dispose();
      gl.deleteProgram(batch);
    },
  };
}
