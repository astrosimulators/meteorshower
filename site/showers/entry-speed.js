// SPDX-License-Identifier: AGPL-3.0-only
import { direction, dot, radians } from '../math.js';
import { entryEscapeSpeed, maxEntrySpeed } from '../meteor/meteor-environment.js';

// JPL approximate Earth–Moon barycenter orbit, Table 2a (covers the historical
// storms). Distances in km, angles in the J2000 ecliptic, time in centuries.
// https://ssd.jpl.nasa.gov/planets/approx_pos.html
// https://ssd.jpl.nasa.gov/astro_par.html
const solarGM = 132712440041.279419;
const au = 149597870.7;
const obliquity = 23.43928 * radians;

function earthOrbit(time) {
  const t = (time - Date.UTC(2000, 0, 1, 12)) / (36525 * 86400000);
  const axis = (1.00000018 - 0.00000003 * t) * au;
  const e = 0.01673163 - 0.00003661 * t;
  const tilt = (-0.00054346 - 0.01337178 * t) * radians;
  const node = (-5.11260389 - 0.24123856 * t) * radians;
  const perihelion = (102.93005885 + 0.31795260 * t) * radians;
  const anomaly = (100.46691572 + 35999.37306329 * t) * radians - perihelion;
  let E = anomaly;
  for (let i = 0; i < 6; i++) E = anomaly + e * Math.sin(E);

  // Velocity in the orbital plane, then rotate to the radiant's J2000 frame.
  const scale = Math.sqrt(solarGM / axis) / (1 - e * Math.cos(E));
  const vx = -scale * Math.sin(E);
  const vy = scale * Math.sqrt(1 - e * e) * Math.cos(E);
  const omega = perihelion - node;
  const along = vx * Math.cos(omega) - vy * Math.sin(omega);
  const across = vx * Math.sin(omega) + vy * Math.cos(omega);
  const x = along * Math.cos(node) - across * Math.cos(tilt) * Math.sin(node);
  const y = along * Math.sin(node) + across * Math.cos(tilt) * Math.cos(node);
  const z = across * Math.sin(tilt);
  const velocity = [x, y * Math.cos(obliquity) - z * Math.sin(obliquity),
    y * Math.sin(obliquity) + z * Math.cos(obliquity)];
  return { axis, velocity };
}

// Solve |vEarth - vGeo * radiant| = solar escape speed. By vis-viva,
// vEscapeSun² - |vEarth|² = GM / a. Add Earth's gravitational acceleration
// only after solving for the incoming geocentric speed. Use the peak once
// per preset so scrubbing the night or moving the observer cannot change it.
export function entrySpeedCeiling({ ra, dec }, time) {
  const { axis, velocity } = earthOrbit(time);
  const projection = dot(velocity, direction(ra * radians, dec * radians));
  const geocentric = projection + Math.sqrt(projection ** 2 + solarGM / axis);
  return Math.min(maxEntrySpeed, Math.hypot(geocentric, entryEscapeSpeed));
}
