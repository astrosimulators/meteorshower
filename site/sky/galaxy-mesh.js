// SPDX-License-Identifier: AGPL-3.0-only
// MWY1 stores rings at increasing Galactic latitudes. Their longitude
// spacing varies with the detail in the sky. See tools/prepare-galaxy.py.
function stitchRings(indices, cursor, offset, south, north) {
  // Advance the nearer next longitude, wrapping the final edge to zero.
  // The poles collapse to a single point, so omit their zero-length edge.
  let a = 0;
  let b = 0;
  while (a < south || b < north) {
    const low = offset - south + a % south;
    const high = offset + b % north;
    let next;
    if ((a + 1) * north <= (b + 1) * south) {
      a++;
      if (south === 1) continue;
      next = offset - south + a % south;
    } else {
      b++;
      if (north === 1) continue;
      next = offset + b % north;
    }
    indices[cursor++] = low;
    indices[cursor++] = next;
    indices[cursor++] = high;
  }
  return cursor;
}

export function decodeGalaxy(buffer) {
  const header = new DataView(buffer);
  if (buffer.byteLength < 12 || header.getUint32(0) !== 0x4d575931) {
    throw Error('Unrecognized Milky Way model');
  }
  const rings = header.getUint32(4, true);
  const count = header.getUint32(8, true);
  const start = 12 + 8 * rings;
  if (rings < 3 || count < 5 || start + 3 * count !== buffer.byteLength) {
    throw Error('Invalid Milky Way model size');
  }
  const colors = new Uint8Array(buffer, start + 2 * count);
  const vertices = new Float32Array(5 * count);
  const indices = new Uint32Array(6 * (count - 2));
  let offset = 0;
  let cursor = 0;
  let previous = 0;
  let latitude = -Infinity;
  for (let ring = 0; ring < rings; ring++) {
    const degrees = header.getFloat32(12 + 8 * ring, true);
    const size = header.getUint32(16 + 8 * ring, true);
    const pole = ring === 0 || ring === rings - 1;
    if (!(degrees > latitude) || offset + size > count ||
        (pole ? size !== 1 || degrees !== (ring === 0 ? -90 : 90) : size < 3)) {
      throw Error('Invalid Milky Way sampling ring');
    }
    latitude = degrees;
    const radians = degrees * Math.PI / 180;
    const radius = Math.cos(radians);
    const z = Math.sin(radians);
    for (let j = 0; j < size; j++) {
      const longitude = 2 * Math.PI * j / size;
      const x = radius * Math.cos(longitude);
      const y = radius * Math.sin(longitude);
      const i = offset + j;
      const flux = header.getUint16(start + 2 * i, true);
      if (!flux) throw Error('Missing Milky Way photometry');
      // Galactic to ICRS, followed by V radiance and B−V.
      vertices[5 * i]     = -0.0548755604 * x + 0.4941094279 * y - 0.8676661490 * z;
      vertices[5 * i + 1] = -0.8734370902 * x - 0.4448296300 * y - 0.1980763734 * z;
      vertices[5 * i + 2] = -0.4838350155 * x + 0.7469822445 * y + 0.4559837762 * z;
      vertices[5 * i + 3] = flux / 2048;
      vertices[5 * i + 4] = colors[i] / 128;
    }
    if (previous) cursor = stitchRings(indices, cursor, offset, previous, size);
    offset += size;
    previous = size;
  }
  if (offset !== count || cursor !== indices.length) throw Error('Incomplete Milky Way mesh');
  return { vertices, indices };
}
