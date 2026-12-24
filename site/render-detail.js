// SPDX-License-Identifier: AGPL-3.0-only

// Drawing buffer scale cap, maximum mature train texel in CSS pixels
// (zero uses the optical limit), and fresh tip subdivisions per second.
export const fullDetail = Object.freeze({ resolution: 2, trainTexel: 0, tipRate: 45 });
const levels = [
  fullDetail,
  Object.freeze({ resolution: 1.75, trainTexel: 0.85, tipRate: 36 }),
  Object.freeze({ resolution: 1.5, trainTexel: 1, tipRate: 30 }),
];

// Only the viewer measures pressure. Neither the shower nor the flight
// workers participate in detail selection.
export class RenderDetail {
  #level = 0;
  #peak = 0;
  #elapsed = 0;
  #work = 0;
  #frames = 0;
  #slow = 0;
  #fast = 0;

  get current() { return levels[this.#level]; }

  pause() {
    this.#elapsed = this.#work = this.#frames = this.#slow = this.#fast = 0;
  }

  reset() {
    this.pause();
    this.#level = this.#peak = 0;
  }

  observe(frameMs, workMs) {
    if (frameMs <= 0 || frameMs > 150) {
      this.pause();
      return;
    }
    this.#elapsed += frameMs;
    this.#work += workMs;
    this.#frames++;
    if (this.#elapsed < 1000) return;

    // Require expensive frames as well as slow cadence. A browser can
    // pace a quiet view at a low refresh rate even with ample headroom.
    const interval = this.#elapsed / this.#frames;
    const work = this.#work / this.#frames;
    this.#elapsed = this.#work = this.#frames = 0;
    this.#slow = interval > 34 && work > 12 ? this.#slow + 1 : 0;
    this.#fast = interval < 24 && work < 16 ? this.#fast + 1 : 0;
    if (this.#slow >= 2 && this.#level < levels.length - 1) {
      this.#level++;
      this.#peak = Math.max(this.#peak, this.#level);
      this.#slow = 0;
    } else if (this.#fast >= 6 && this.#level > 0) {
      this.#level--;
      this.#fast = 0;
    }
  }

  report() {
    return `Adaptive rendering: level ${this.#level} (peak ${this.#peak}) · ${this.current.tipRate} tip subdivisions/s`;
  }
}
