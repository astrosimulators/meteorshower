// SPDX-License-Identifier: AGPL-3.0-only
import { responseSamples } from './appearance.js';
import { skySide, moonSide, curveSize, contrastRows } from './meteor-visibility.js';

// R16F atlas shared by moving heads, wakes, direct trains and the cache.
// A sky map and its lunar inset sit side by side above the 1-D responses.
// Shader addressing and CPU uploads must always use the same row offsets.
export const curveRow = skySide;
export const contrastRow = curveRow + 1;
export const observerRow = contrastRow + contrastRows;
const unit = 2;
export const visibilityUniforms = ['visibilityTable', 'moonCenter', 'referenceOffset', 'pointScale', 'lineScale'];

export function createVisibilityTexture(gl) {
  const visibilityTable = gl.createTexture();
  let current, skyRevision, toneRevision;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, visibilityTable);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, Math.max(skySide + moonSide, curveSize, responseSamples), observerRow + 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);

  function bind(visibility) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, visibilityTable);
    const changed = current !== visibility;
    if (changed) {
      current = visibility;
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, contrastRow, curveSize, contrastRows, gl.RED, gl.FLOAT, visibility.contrast);
    }
    if (changed || skyRevision !== visibility.skyRevision) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, skySide, skySide, gl.RED, gl.FLOAT, visibility.sky);
      if (visibility.hasMoon)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, skySide, 0, moonSide, moonSide, gl.RED, gl.FLOAT, visibility.moon);
      skyRevision = visibility.skyRevision;
    }
    if (changed || toneRevision !== visibility.toneRevision) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, curveRow, curveSize, 1, gl.RED, gl.FLOAT, visibility.curve);
      toneRevision = visibility.toneRevision;
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  function setObserver(observer, programs) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, visibilityTable);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, observerRow, responseSamples, 1, gl.RED, gl.FLOAT, observer.curve);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (const { program, uniforms } of programs) {
      gl.useProgram(program);
      gl.uniform1i(uniforms.visibilityTable, unit);
      if (uniforms.pointScale) gl.uniform4fv(uniforms.pointScale, observer.pointScale);
      if (uniforms.lineScale) gl.uniform3fv(uniforms.lineScale, observer.lineScale);
    }
  }

  return { bind, setObserver, dispose() { gl.deleteTexture(visibilityTable); } };
}

export function setSkyUniforms(gl, u, visibility) {
  gl.uniform2fv(u.moonCenter, visibility.moonCenter);
  gl.uniform1f(u.referenceOffset, visibility.referenceOffset);
}
