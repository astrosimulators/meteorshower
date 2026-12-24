// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { direction, dot, radians } from '../site/math.js';
import { aimAtShower } from '../site/sky/shower-camera.js';
import { viewFov } from '../site/view-settings.js';

// Independently project the apparent radiant into the level camera's axes.
// Exercise retained zooms after site/year changes as well as fresh views.
function checkAim(bearing, height, aspect, zoom, top, bottom) {
  const radiant = direction(bearing * radians, height * radians);
  const fov = zoom * radians;
  const aim = aimAtShower({ radiant, aboveHorizon: true, aspect, fov, top, bottom });
  const yaw = Math.atan2(aim[1], aim[0]);
  const pitch = Math.asin(aim[2]);
  const cosAngle = dot(aim, radiant);
  const scale = 0.5 / ((1 + cosAngle) * Math.tan(fov / 4));
  const x = 0.5 + scale * dot(radiant, direction(yaw + Math.PI / 2, 0)) / Math.max(1, aspect);
  const y = 0.5 - scale * dot(radiant, direction(yaw, pitch + Math.PI / 2)) * Math.min(1, aspect);
  assert(Math.abs(Math.hypot(...aim) - 1) < 1e-10);
  assert(x > 0.1 && x < 0.9 && y >= top - 1e-8 && y <= bottom + 1e-8,
    JSON.stringify({ bearing, height, aspect, zoom, top, bottom, x, y }));
  return { yaw, pitch, offset: Math.acos(cosAngle) / radians };
}

for (const aspect of [0.5, 0.6, 0.75, 1, 1.5, 2]) {
  for (const zoom of [viewFov.min, 90, viewFov.initial, 150, viewFov.max]) {
    for (const [top, bottom] of [[0, 1], [0.18, 0.78], [0.32, 0.6]]) {
      for (let height = -2; height <= 90; height += 0.5) {
        checkAim(357, height, aspect, zoom, top, bottom);
      }
    }
  }
}

// A low radiant already has foreground. Preserve the original meridian.
const low = checkAim(82, 22, 0.55, 120, 0.2, 0.8);
assert(Math.abs(low.yaw / radians - 82) < 1e-5);
assert(Math.abs(low.pitch / radians - 52) < 1e-5);
for (const aspect of [0.5, 0.6, 0.75, 1, 1.5, 2]) {
  const high = checkAim(100, 61, aspect, 120, 0.2, 0.7);
  assert(Math.abs(high.offset - 30) < 1e-6);
  const horizon = 0.5 + 0.5 * Math.tan(high.pitch / 2) * Math.min(1, aspect) / Math.tan(30 * radians);
  assert(horizon >= 0.75 - 1e-8 && horizon <= 0.83 + 1e-8);
  const hidden = aimAtShower({ radiant: direction(2, -0.3), aboveHorizon: false,
    aspect, fov: 120 * radians, top: 0.2, bottom: 0.7 });
  assert(Math.abs(Math.atan2(hidden[1], hidden[0]) - 2) < 1e-8 && hidden[2] > 0);
}
console.log('Automatic framing, radiant clearance and horizon placement passed.');
