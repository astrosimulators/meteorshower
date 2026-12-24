// SPDX-License-Identifier: AGPL-3.0-only
import { configureSampling } from './appearance.js';
import { visualLimit } from './photometry.js';
import { radians } from '../math.js';
import { viewFov } from '../view-settings.js';
import { createMeteorCamera } from './meteor-camera.js';

export function createStellarium(stel) {
  stel._core_set_fov_limits(viewFov.min * radians, viewFov.max * radians);
  const projectionBuffer = stel._malloc(24);
  if (!projectionBuffer) throw Error('Cannot allocate sky projection buffer');
  const camera = createMeteorCamera(stel);
  const { core } = stel;
  const accent = getComputedStyle(stel.canvas).getPropertyValue('--accent-rgb');
  core.constellations.guide_color = accent.split(',').map(channel => Number(channel) / 255);
  core.landscapes.visible = true;
  core.display_limit_mag = visualLimit;
  core.time_speed = 0;
  const releaseSampling = configureSampling(core);

  function project([x, y, z]) {
    if (!stel._prototype_project(x, y, z, projectionBuffer)) return null;
    const offset = projectionBuffer / Float64Array.BYTES_PER_ELEMENT;
    return [stel.HEAPF64[offset], stel.HEAPF64[offset + 1]];
  }

  // Solid Earth clips the geometric ray. Local terrain clips the apparent ray.
  // Test the saved direction and new taps against exactly the same sky.
  const belowHorizon = local => local[2] < stel._prototype_horizon_height();
  function obstruction(local, observed) {
    if (belowHorizon(local)) return 'horizon';
    const [north, east, up] = observed;
    return stel._prototype_terrain_blocked(Math.atan2(east, north), up) ? 'terrain' : null;
  }

  // Panning and zooming change the projection, never the line of sight
  // through the landscape. Share one check between the marker and picker.
  let sightline;
  function locateRadiant(radiant, panorama) {
    if (sightline?.panorama === panorama && sightline.elevation === core.observer.elevation
        && radiant.every((n, i) => n === sightline.radiant[i])) {
      return sightline;
    }
    const observed = stel.convertFrame(core.observer, 'OBSERVED_GEOM', 'OBSERVED', radiant);
    const blocked = obstruction(radiant, observed);
    sightline = { radiant, panorama, observed, elevation: core.observer.elevation, blocked, visible: !blocked };
    return sightline;
  }

  // Invert the same stereographic lens as the meteor overlay. Stellarium
  // then removes the camera rotation, refraction and observer transform.
  function pickRadiant(u, v) {
    const lens = camera.read();
    const x = (u - 0.5) / lens.x;
    const y = (0.5 - v) / lens.y;
    const k = 2 / (1 + x * x + y * y);
    const ray = [k * x, k * y, 1 - k];
    const observed = stel.convertFrame(core.observer, 'VIEW', 'OBSERVED', ray);
    const local = stel.convertFrame(core.observer, 'OBSERVED', 'OBSERVED_GEOM', observed);
    const blocked = obstruction(local, observed);
    if (blocked) return { blocked };
    const [a, b, c] = stel.convertFrame(core.observer, 'OBSERVED_GEOM', 'ICRF', local);
    const ra = Math.atan2(b, a) / radians;
    const dec = Math.atan2(c, Math.hypot(a, b)) / radians;
    return { radiant: { ra: Number(((ra + 360) % 360).toFixed(8)) % 360, dec: Number(dec.toFixed(8)) } };
  }

  return {
    locateRadiant, pickRadiant, belowHorizon,
    meteorCamera: camera.read,
    projectVisible: project,
    populationLuminance: () => stel._prototype_population_luminance(),
    scintillation: (time, enabled) => stel._prototype_set_scintillation(time, Number(enabled)),
    dispose() {
      releaseSampling();
      camera.dispose();
      stel._free(projectionBuffer);
    },
  };
}
