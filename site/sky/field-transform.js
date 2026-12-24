// SPDX-License-Identifier: AGPL-3.0-only
// CAT16 composed with linear sRGB -> XYZ and normalized at D65. The field
// estimate is an approximation for a settled view, independent of zoom,
// camera motion and flashes. This is not a full color appearance model.
const sensors = [
  [0.310380925, 0.617424083, 0.072194992],
  [0.151316076, 0.764720632, 0.083963292],
  [0.025794360, 0.136314560, 0.837891079],
];
const inverse = [
  [5.313019786, -4.284584593, -0.028435193],
  [-1.052128112, 2.179918934, -0.127790821],
  [0.007607711, -0.222745624, 1.215137913],
];

export function fieldTransform({ surfaceLight, eyeWeight }) {
  const matrix = new Float32Array(9);
  const change = new Float64Array(3);
  let red, green, blue;
  return (r, g, b) => {
    if (r === red && g === green && b === blue) return matrix;
    red = r;
    green = g;
    blue = b;
    const lux = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Use the reflected adaptation field of a neutral 18% surface.
    // Incident lux / pi would assume a perfect white environment.
    const reflectance = 0.18;
    const luminance = reflectance * lux / Math.PI;
    const degree = eyeWeight * 0.8 * (1 - Math.exp((-luminance - 42) / 92) / 3.6);
    // Regularize the sensor gains toward neutral below the mesopic range.
    const prior = surfaceLight * Math.PI / reflectance;
    for (let k = 0; k < 3; k++) {
      const sensor = sensors[k][0] * r + sensors[k][1] * g + sensors[k][2] * b;
      change[k] = degree * (lux - sensor) / (prior + Math.max(0, sensor));
    }
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let value = Number(i === j);
        for (let k = 0; k < 3; k++) value += inverse[i][k] * change[k] * sensors[k][j];
        matrix[3 * j + i] = value;
      }
    }
    return matrix;
  };
}
