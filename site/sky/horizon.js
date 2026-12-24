// SPDX-License-Identifier: AGPL-3.0-only
import { skyProjection } from './sky-projection.js';

// The sky target holds the upper hemisphere mirrored across level.
// Direct rays below horizontal follow spherical paths. Interpolate each
// side of the tangent separately, then average coverage over a pixel.
export const horizon = `
${skyProjection}
uniform highp sampler2D grazing;
uniform vec2 footprint; // mesh spacing and half-width at the horizon
uniform vec4 limb; // sin(dip), nadir / tangent distance, tangent row, exposure

uniform float horizonZ; // apparent Earth limb, also present at night

float groundRange(float t, float d) {
  // Near root of the ray/sphere quadratic, scaled by tangent length.
  return t / (d + sqrt(max(0.0, (d-t)*(d+t))));
}

// Only direct celestial light uses the solid limb. The diffuse sky stays
// continuous until the registered photographic terrain covers it.
vec3 directSky(vec3 background, vec3 ray, float pixel) {
  if (limb.w == 0.0) return background;
  float d = -ray.z;
  if (d <= 0.0) return background;
  // Limit the correction to the support of the first below-horizon
  // mesh node. Further down, the panoramas are already opaque.
  float basis = 1.0 - abs(d / footprint.x - 1.0);
  if (basis <= 0.0) return background;
  vec2 size = vec2(textureSize(grazing, 0));
  float u = atan(ray.y, ray.x) / 6.28318530718 + 0.5 / size.x;
  float t = limb.x;
  float skyRow = min(d / t, 1.0) * limb.z;
  float distanceRatio = groundRange(t, d);
  float q = clamp((distanceRatio - limb.y) / (1.0 - limb.y), 0.0, 1.0);
  float groundRow = limb.z + 1.0 + q * (size.y - limb.z - 2.0);
  vec4 air = textureLod(grazing, vec2(u, (skyRow + 0.5) / size.y), 0.0);
  vec4 land = textureLod(grazing, vec2(u, (groundRow + 0.5) / size.y), 0.0);
  // Match the existing atmospheric filter, adding the pixel box variance.
  float sigma = sqrt(footprint.y * footprint.y + pixel * pixel / 12.0);
  float landCoverage = smoothstep(t - 2.0*sigma, t + 2.0*sigma, d);
  vec4 direct = mix(air, land, landCoverage);
  // Retain the calibrated horizon node. Insert the signed radiance
  // with the same linear basis as the first cell of the sky mesh.
  float edge = min(d, 2.0 * footprint.x - d);
  float amount = basis * direct.a * smoothstep(0.0, sigma, edge);
  return mix(background, direct.rgb * limb.w, amount);
}
`;

export function createHorizon(gl, program) {
  const uniform = name => gl.getUniformLocation(program, name);
  const rotation = uniform('cameraRotation'), lens = uniform('lens'), limb = uniform('limb');
  const footprint = uniform('footprint'), horizonZ = uniform('horizonZ');
  const texture = gl.createTexture();
  gl.uniform1i(uniform('grazing'), 1);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0);
  let revision = -1;
  return {
    bind(heap, start, id, width, height, view) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1f(horizonZ, view == null ? -1 : heap[view + 17]);
      if (view != null) {
        gl.uniformMatrix3fv(rotation, false, heap, view, 9);
        gl.uniform2fv(lens, heap, view + 9, 2);
      }
      if (!start) {
        gl.uniform4f(limb, 0, 0, 0, 0);
        return;
      }
      if (id !== revision) {
        if (revision < 0)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, null);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, heap, start);
        revision = id;
      }
      gl.uniform4fv(limb, heap, view + 11, 4);
      gl.uniform2fv(footprint, heap, view + 15, 2);
    },
    dispose() { gl.deleteTexture(texture); },
  };
}
