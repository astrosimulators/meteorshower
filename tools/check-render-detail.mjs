// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { RenderDetail, fullDetail } from '../site/render-detail.js';

const detail = new RenderDetail();
function frames(count, interval = 40, work = 27) {
  for (let i = 0; i < count; i++) detail.observe(interval, work);
}

// Slow browser pacing, a single hitch and a busy but smooth sky are
// insufficient reasons to sacrifice detail.
frames(125, 40, 5);
frames(1, 500, 450);
frames(240, 25, 21);
frames(100, 1000 / 30, 23);
assert.equal(detail.current, fullDetail);

// Two consecutive slow windows per step, even with no meteors in view.
// Backgrounding and profiling discard partial measurements.
detail.reset();
frames(49);
assert.equal(detail.current, fullDetail);
detail.pause();
frames(49);
assert.equal(detail.current, fullDetail);
frames(1);
assert.deepEqual(detail.current, { resolution: 1.75, trainTexel: 0.85, tipRate: 36 });
frames(49);
frames(1, 1250, 800);
frames(49);
assert.equal(detail.current.resolution, 1.75);
frames(1);
frames(500);
assert.deepEqual(detail.current, { resolution: 1.5, trainTexel: 1, tipRate: 30 });
assert.match(detail.report(), /level 2 .*peak 2/);

// A marginal recovery should not resize the canvas repeatedly.
frames(240, 25, 10);
frames(360, 16.7, 16.5);
frames(359, 16.7, 9);
assert.equal(detail.current.resolution, 1.5);
frames(1, 16.7, 9);
assert.equal(detail.current.resolution, 1.75);
frames(360, 16.7, 9);
assert.equal(detail.current, fullDetail);
assert.match(detail.report(), /level 0 .*peak 2/);

frames(50);
detail.reset();
assert.equal(detail.current, fullDetail);
assert.match(detail.report(), /level 0 .*peak 0/);
console.log('Render pressure, pauses, recovery, and reset passed.');
