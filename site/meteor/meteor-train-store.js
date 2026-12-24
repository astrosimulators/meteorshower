// SPDX-License-Identifier: AGPL-3.0-only
import { recordsPerRow, rgba, trainField, endpointTexels } from './meteor-gpu-layout.js';
import { addInstances } from './meteor-trail-store.js';

const bins = [8, 16, 24, 32, recordsPerRow];
const pageRows = 2048;
const emptyTrain = new Float32Array(rgba);
const rowWidth = size => 1 + size * endpointTexels;
const uploadRows = 32;

// One RGBA32F row per resident. The first texel holds birth, span count,
// expiry and duration. Replace the repeated duration in each left endpoint
// with its span's expiry. Packed velocity codes stay exact in float32.
function writeRow(buffer, offset, train) {
  const { first, count } = train.slot;
  buffer[offset++] = train.birth;
  buffer[offset++] = count;
  buffer[offset++] = train.end;
  buffer[offset++] = train.duration;
  const stride = endpointTexels * rgba;
  buffer.set(train.atlas.subarray(first * stride, (first + count + 1) * stride), offset);
  for (let i = 0; i < count; i++) {
    buffer[offset + (i * endpointTexels + trainField.wind) * rgba + 3] = train.spanEnds[first + i];
  }
  train.atlas = train.times = train.spanEnds = null;
}

export class TrainStore {
  #staging;
  pages = [];
  count = 0;
  spans = 0;
  drawn = 0;
  segments = 0;
  bytes = 0;

  constructor(gl) {
    this.gl = gl;
    this.rows = Math.min(pageRows, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  }

  #page(size) {
    const { gl, rows } = this;
    const texture = gl.createTexture();
    const width = rowWidth(size);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const page = { size, texture, width, open: [], allocated: 0, pending: [],
      refs: new Float32Array(4096), length: 0 };
    this.pages.push(page);
    this.bytes += width * rgba * rows * Float32Array.BYTES_PER_ELEMENT;
    return page;
  }

  add(train, age) {
    // Keep both endpoints of every remaining span, including any interior
    // gaps. Never base lifetime or geometry on the current camera or sky.
    const first = train.spanEnds.findIndex(end => end > age);
    if (first < 0) throw Error('Cannot store an expired train');
    const count = train.spanEnds.findLastIndex(end => end > age) + 1 - first;
    const size = bins.find(n => n >= count + 1);
    if (!size) throw Error('Train exceeds the deposition sampling budget');
    const { rows } = this;
    const page = this.pages.find(p => p.size === size && (p.open.length || p.allocated < rows)) ?? this.#page(size);
    const row = page.open.pop() ?? page.allocated++;
    train.slot = { page, row, first, count };
    page.pending.push(train);
    this.count++;
    this.spans += count;
  }

  // Flush only once, before either the sky snapshot or the live pass
  // can sample these rows. Never overwrite occupied gaps in a reused page.
  flush() {
    const { gl } = this;
    for (const page of this.pages) {
      const { pending, width } = page;
      if (!pending.length) continue;
      this.#staging ??= new Float32Array(uploadRows * rowWidth(recordsPerRow) * rgba);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, page.texture);
      if (pending.length > 1) pending.sort((a, b) => a.slot.row - b.slot.row);
      for (let i = 0; i < pending.length;) {
        const row = pending[i].slot.row;
        let count = 0;
        do {
          writeRow(this.#staging, count * width * rgba, pending[i++]);
          count++;
        } while (i < pending.length && count < uploadRows && pending[i].slot.row === row + count);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, width, count, gl.RGBA, gl.FLOAT, this.#staging);
      }
      pending.length = 0;
    }
  }

  remove(train) {
    if (!train.slot) return;
    const { page, row, count } = train.slot;
    // Removal runs between frames. A pending upload has no GPU row yet.
    if (train.atlas) {
      const at = page.pending.indexOf(train);
      if (at >= 0) page.pending.splice(at, 1);
    }
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, page.texture);
    this.gl.texSubImage2D(this.gl.TEXTURE_2D, 0, 0, row, 1, 1, this.gl.RGBA, this.gl.FLOAT, emptyTrain);
    train.slot = null;
    page.open.push(row);
    this.count--;
    this.spans -= count;
  }

  clear() {
    for (const page of this.pages) this.gl.deleteTexture(page.texture);
    this.pages.length = 0;
    this.count = this.spans = this.bytes = 0;
    this.begin();
  }

  begin() {
    this.drawn = this.segments = 0;
    for (const page of this.pages) page.length = 0;
  }

  drawTrain(train, age, weight) {
    const { page, row, count } = train.slot;
    addInstances(page, row * recordsPerRow, age, weight, count);
    this.drawn++;
    this.segments += count;
  }
}
