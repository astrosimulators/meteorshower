// SPDX-License-Identifier: AGPL-3.0-only
// The renderer consumes the youngest suffix in birth order. Chemical
// lifetimes, however, are unordered. Group consecutive births so an
// expiry sweep can skip entire groups without moving the live suffix.
const blockSize = 128;

export class TrainHistory {
  #blocks = [];
  length = 0;
  persistent = 0;

  clear() {
    this.#blocks.length = 0;
    this.length = this.persistent = 0;
  }

  add(train) {
    let block = this.#blocks.at(-1);
    if (!block || block.items.length === blockSize) {
      block = { items: [], nextExpiry: Infinity };
      this.#blocks.push(block);
    }
    block.items.push(train);
    block.nextExpiry = Math.min(block.nextExpiry, train.birth + train.end);
    this.length++;
    if (train.persistent) this.persistent++;
  }

  expire(time, onRemove) {
    let live = 0;
    for (const block of this.#blocks) {
      // The final check uses elapsed time, just like the render passes.
      // Allow rounding in the sum when scheduling a block for inspection.
      if (time + 1e-9 >= block.nextExpiry) {
        const { items } = block;
        let keep = 0;
        block.nextExpiry = Infinity;
        for (const train of items) {
          if (time - train.birth < train.end) {
            block.nextExpiry = Math.min(block.nextExpiry, train.birth + train.end);
            items[keep++] = train;
          } else {
            this.length--;
            if (train.persistent) {
              this.persistent--;
              onRemove(train);
            }
          }
        }
        items.length = keep;
      }
      if (block.items.length) this.#blocks[live++] = block;
    }
    this.#blocks.length = live;
  }

  after(cutoff, visit) {
    // Most old blocks are already in the topocentric texture.
    let first = this.#blocks.length;
    while (first && this.#blocks[first - 1].items.at(-1).birth > cutoff) first--;
    for (let i = first; i < this.#blocks.length; i++) {
      const { items } = this.#blocks[i];
      for (let j = 0; j < items.length; j++) {
        if (items[j].birth > cutoff) visit(items[j]);
      }
    }
  }
}
