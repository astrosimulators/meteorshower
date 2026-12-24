// SPDX-License-Identifier: AGPL-3.0-only
import { rgba, recordsPerRow, instanceFloats } from './meteor-gpu-layout.js';

// Start small in ordinary showers. Larger pages batch more draws together
// once multiple atlases are necessary, bounded to limit unused texture space.
const firstPageRows = 128;
const maxPageRows = 512;

function openRows(page, count) {
  let start = page.firstFree;
  for (let row = start; row < page.rows.length; row++) {
    if (page.rows[row]) start = row + 1;
    else if (row - start + 1 === count) return start;
  }
  return -1;
}

// One growth check per contiguous range. Wakes submit up to a block
// at once, resident trains their entire row, fresh subspans one at a time.
export function addInstances(page, index, age, part, count = 1) {
  const end = page.length + count * instanceFloats;
  if (end > page.refs.length) {
    const larger = new Float32Array(Math.max(end, page.refs.length * 2));
    larger.set(page.refs);
    page.refs = larger;
  }
  const refs = page.refs;
  let at = page.length;
  while (at < end) {
    refs[at++] = index++;
    refs[at++] = age;
    refs[at++] = part;
  }
  page.length = end;
}

// A contiguous run of atlas rows lives while a wake or young train is
// submitted. Long-lived trains have different ownership in TrainStore.
export class TrailStore {
  #active = [];
  #frame = 0;
  pages = [];

  constructor(gl, texels) {
    this.gl = gl;
    this.width = texels * recordsPerRow;
  }

  begin() {
    this.#frame++;
    for (const page of this.pages) page.length = 0;
  }

  retain(key) {
    const effect = key.directSlot;
    if (effect) effect.frame = this.#frame;
  }

  #newPage(height) {
    const { gl, width } = this;
    const page = { texture: gl.createTexture(), rows: new Uint8Array(height), firstFree: 0, used: 0,
      refs: new Float32Array(1024 * instanceFloats), length: 0 };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, page.texture);
    for (const parameter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, parameter, gl.NEAREST);
    for (const parameter of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, parameter, gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
    this.pages.push(page);
    return page;
  }

  queue(key, rowCount) {
    let effect = key.directSlot;
    if (!effect) {
      const { pages, gl } = this;
      let page, row;
      for (const candidate of pages) {
        if (candidate.rows.length - candidate.used < rowCount) continue;
        row = openRows(candidate, rowCount);
        if (row >= 0) { page = candidate; break; }
      }
      if (!page) {
        const height = Math.min(maxPageRows, firstPageRows * 2 ** pages.length);
        page = this.#newPage(Math.max(height, rowCount));
        row = 0;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, page.texture);
      // Flights occupy complete rows. Trains only upload their knots.
      const columns = key.atlas.length / (rgba * rowCount);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, columns, rowCount, gl.RGBA, gl.FLOAT, key.atlas);
      page.rows.fill(1, row, row + rowCount);
      page.used += rowCount;
      if (row === page.firstFree) page.firstFree += rowCount;
      effect = { page, row, rowCount, frame: this.#frame };
      key.directSlot = effect;
      this.#active.push(key);
    }
    effect.frame = this.#frame;
    return effect;
  }

  releaseUnused() {
    const { gl, pages } = this;
    // Walk a dense set of owners. Surviving slots stay on the flight or
    // train, avoiding a per-frame key lookup and temporary entry pairs.
    let keep = 0;
    for (const key of this.#active) {
      const effect = key.directSlot;
      if (effect.frame === this.#frame) {
        this.#active[keep++] = key;
        continue;
      }
      effect.page.rows.fill(0, effect.row, effect.row + effect.rowCount);
      effect.page.used -= effect.rowCount;
      effect.page.firstFree = Math.min(effect.page.firstFree, effect.row);
      key.directSlot = null;
    }
    this.#active.length = keep;

    // Keep one empty page for the next frame.
    let empty = false;
    let next = 0;
    for (const page of pages) {
      if (page.used || !empty) {
        pages[next++] = page;
        empty ||= !page.used;
      } else {
        gl.deleteTexture(page.texture);
      }
    }
    pages.length = next;
  }

  dispose() {
    for (const page of this.pages) this.gl.deleteTexture(page.texture);
    this.pages.length = 0;
    for (const key of this.#active) key.directSlot = null;
    this.#active.length = 0;
  }
}
