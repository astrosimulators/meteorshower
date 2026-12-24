// SPDX-License-Identifier: AGPL-3.0-only

// Optical scatter after local adaptation. For a Moffat profile with beta=2,
// a / (1 + a*r²)² integrates to pi in unit-radius coordinates for any a.
// Redistribute the fitted light between scales without inflating the wings.
// The taper retains 99.59% and 89.03% respectively. Correct each integral
// so a unit white profile deposits 0.069264 * pi * radius² before exposure.
export const glare = `
vec3 opticalGlare(vec2 offset, vec3 core, vec3 wing) {
  float r2 = dot(offset, offset);
  vec2 p = vec2(360.0, 12.0);
  vec2 a = 1.0 / (1.0 + p * r2);
  const vec2 energy = 0.069264 * vec2(0.30, 0.70) / vec2(0.995887, 0.890283);
  vec2 weight = energy * p * a * a;
  return (core * weight.x + wing * weight.y) * (1.0 - smoothstep(0.4, 1.0, r2));
}
`;
