// SPDX-License-Identifier: AGPL-3.0-only
export const skyProjection = `
uniform mat3 cameraRotation;
uniform vec2 lens;

vec3 skyDirection(vec2 uv) {
  vec2 p = (uv - 0.5) / lens;
  float squared = dot(p, p);
  return (vec3(2.0 * p, squared - 1.0) / (1.0 + squared)) * cameraRotation;
}
`;
