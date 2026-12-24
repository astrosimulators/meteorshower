// SPDX-License-Identifier: AGPL-3.0-only
import { clamp, direction, mix, radians } from '../math.js';
import { altitudeOf } from './observing-conditions.js';

const preferredOffset = 30 * radians;

// With level roll, the central horizon projects tan(pitch / 2) below
// center in stereographic coordinates. Leave more foreground on tall
// screens. Stop when the preferred ring reaches the zenith, even when
// zoomed out far enough to see the horizon on both sides of the sky.
function horizonPitch(aspect, halfHeight) {
  const horizon = mix(0.78, 0.83, clamp(2 * aspect - 1));
  return Math.min(2 * Math.atan((2 * horizon - 1) * halfHeight), Math.PI / 2 - preferredOffset);
}

// At angular separation d and camera pitch p, projected height is
// (sin(altitude) - sin(p) cos(d)) / (cos(p) (1 + cos(d))).
// Invert it for the highest pitch that keeps a low radiant above the dock.
// When the full ring fits, this reduces to looking d above the radiant.
function highestPitch(altitude, offset, roomBelow) {
  if (roomBelow >= Math.tan(offset / 2)) return altitude + offset;
  const drop = roomBelow * (1 + Math.cos(offset));
  const scale = Math.hypot(Math.cos(offset), drop);
  return Math.atan2(drop, Math.cos(offset)) + Math.asin(clamp(Math.sin(altitude) / scale, -1, 1));
}

export function aimAtShower({ radiant, aboveHorizon, aspect, fov, top, bottom }) {
  const azimuth = Math.atan2(radiant[1], radiant[0]);
  const halfShort = Math.tan(fov / 4);
  const halfHeight = halfShort / Math.min(1, aspect);
  const target = horizonPitch(aspect, halfHeight);
  if (!aboveHorizon) return direction(azimuth, target);

  // At narrow zooms keep the preferred ring in the inner two thirds
  // of the short dimension. All other limits use the actual control bounds.
  const altitude = altitudeOf(radiant);
  const offset = Math.min(preferredOffset, 2 * Math.atan(halfShort * 2 / 3));
  const roomAbove = (1 - 2 * top) * halfHeight;
  const roomBelow = (2 * bottom - 1) * halfHeight;
  const lowest = altitude - 2 * Math.atan(roomAbove);
  const pitch = clamp(target, lowest, highestPitch(altitude, offset, roomBelow));
  if (pitch === lowest || altitude === Math.PI / 2 || Math.abs(altitude - pitch) >= offset) return direction(azimuth, pitch);

  // Turning sideways raises the marker. Limit the separation at the
  // header, then use the spherical cosine rule to solve for azimuth.
  const vertical = Math.sin(pitch);
  const horizontal = Math.cos(pitch);
  const sinAlt = Math.sin(altitude);
  const headerCos = (sinAlt - roomAbove * horizontal) / (vertical + roomAbove * horizontal);
  const cosOffset = Math.max(Math.cos(offset), headerCos);
  const cosTurn = (cosOffset - sinAlt * vertical) / (Math.cos(altitude) * horizontal);
  return direction(azimuth + Math.acos(clamp(cosTurn, -1, 1)), pitch);
}
