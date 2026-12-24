// SPDX-License-Identifier: AGPL-3.0-only
import { bend, columnNames, depression, intervals, lower, spectraAt, upper } from './spectral-transport.js';
import { glslFloat } from '../webgl-program.js';

// The same small texture serves the live, resident, bake and reproject
// passes. Rebuild only when the observer moves to another elevation.
export const spectrumUnit = 4;
export function createColumnTable(gl) {
  const texture = gl.createTexture();
  const width = intervals + 1;
  gl.activeTexture(gl.TEXTURE0 + spectrumUnit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, columnNames.length);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  let current;
  return {
    bind(site) {
      gl.activeTexture(gl.TEXTURE0 + spectrumUnit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (current !== site) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, columnNames.length,
          gl.RGBA, gl.FLOAT, spectraAt(site).column);
        current = site;
      }
      gl.activeTexture(gl.TEXTURE0);
    },
    dispose() { gl.deleteTexture(texture); },
  };
}

export const trainSpectra = `
uniform highp sampler2D columnTable;
float spectralColumn(float height) {
  float s = clamp(height, 0.0, 1.0);
  float row = height < 0.0 ? ${glslFloat(lower)} * max(-1.0, height / ${depression})
                          : ${upper * (1 + bend)} * s / (s + ${bend});
  return (${lower + .5} + row) / ${glslFloat(intervals + 1)};
}
${columnNames.map((name, i) => `
vec3 ${name}Spectrum(float x) {
  vec3 rgb = textureLod(columnTable, vec2(x, ${(i + 0.5) / columnNames.length}), 0.0).rgb;
  return ${['plasma', 'chemistry'].includes(name) ? 'rgb' : 'rgb / max(luminance(rgb), 1e-10)'};
}`).join('')}
struct ColumnBeam { vec3 plasma; vec3 chemistry; };
ColumnBeam columnBeam(float x) {
  return ColumnBeam(plasmaSpectrum(x), chemistrySpectrum(x));
}
`;
