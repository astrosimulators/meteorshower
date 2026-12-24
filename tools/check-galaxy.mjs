// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeGalaxy } from '../site/sky/galaxy-mesh.js';

const bytes = readFileSync(new URL('../site/skydata/galaxy.bin', import.meta.url));
const buffer = new Uint8Array(bytes).buffer;
const { vertices, indices } = decodeGalaxy(buffer);
const rings = bytes.readUInt32LE(4);
const count = bytes.readUInt32LE(8);
const start = 12 + 8 * rings;
const position = i => vertices.subarray(5 * i, 5 * i + 3);
assert.equal(vertices.length, 5 * count);
assert.equal(indices.length, 6 * (count - 2));
for (let i = 0; i < count; i++) {
  const j = 5 * i;
  assert(Math.abs(Math.hypot(vertices[j], vertices[j + 1], vertices[j + 2]) - 1) < 1e-6);
  assert.equal(vertices[j + 3], bytes.readUInt16LE(start + 2 * i) / 2048);
  assert.equal(vertices[j + 4], bytes[start + 2 * count + i] / 128);
}

// Each triangle must face outward, including the two polar fans. A closed
// sphere has exactly one directed edge in each direction along every join.
const edges = new Set();
for (let i = 0; i < indices.length; i += 3) {
  const a = indices[i], b = indices[i + 1], c = indices[i + 2];
  const [x, y, z] = position(a);
  const [u, v, w] = position(b);
  const [p, q, r] = position(c);
  assert(x * (v * r - w * q) + y * (w * p - u * r) + z * (u * q - v * p) > 0);
  edges.add(a * count + b).add(b * count + c).add(c * count + a);
}
assert.equal(edges.size, indices.length);
for (const edge of edges) assert(edges.has((edge % count) * count + Math.floor(edge / count)));

// The first point of the Galactic equator is the Galactic center in ICRS.
let center;
let first = 0;
for (let i = 0; i < rings; i++) {
  const size = bytes.readUInt32LE(16 + 8 * i);
  if (size > 1) assert(edges.has((first + size - 1) * count + first), 'Open longitude seam');
  if (bytes.readFloatLE(12 + 8 * i) === 0) center = position(first);
  first += size;
}
assert(center, 'Missing equatorial ring');
assert(Math.hypot(center[0] + 0.054876, center[1] + 0.873437, center[2] + 0.483835) < 1e-6);
assert(position(0).every((value, i) => Math.abs(value + position(count - 1)[i]) < 1e-6));

// Bad data must fail the decoder before any geometry reaches the GPU.
for (const length of [0, 11, buffer.byteLength - 1]) {
  assert.throws(() => decodeGalaxy(buffer.slice(0, length)), /Milky Way/);
}
for (const damage of [
  data => data.setUint8(0, 0),
  data => data.setUint32(4, 0, true),
  data => data.setUint32(8, count + 1, true),
  data => data.setFloat32(12, -89, true),
  data => data.setFloat32(20, NaN, true),
  data => data.setFloat32(20, -90, true),
  data => data.setUint32(24, 2, true),
  data => data.setUint32(24, count, true),
  data => data.setUint16(start, 0, true),
]) {
  const copy = buffer.slice(0);
  damage(new DataView(copy));
  assert.throws(() => decodeGalaxy(copy), /Milky Way/);
}
console.log('Milky Way photometry, mesh closure, winding and corrupt data checks passed.');
