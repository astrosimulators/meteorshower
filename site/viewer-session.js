// SPDX-License-Identifier: AGPL-3.0-only
import { customId } from './showers/shower-state.js';
import { direction, radians } from './math.js';
import { createObservingConditions } from './sky/observing-conditions.js';
import { createObservingPlanner, planningPoint } from './sky/observing-planner.js';
import { radiantDirection } from './sky/observing.js';
import { aimAtShower } from './sky/shower-camera.js';
import { defaultViewLayers, defaultViewSelects, viewFov } from './view-settings.js';

const degrees = angle => angle / radians;
const wrap = angle => (degrees(angle) % 360 + 360) % 360;

// Catalog returns open at their primary peak. Restoring a view bypasses that choice.
export function createViewerSession({ engine, shower, layers, display, frame }) {
  const { core } = engine;
  const calculateViewing = createObservingConditions();
  const options = { ...defaultViewSelects };
  let placeId;
  // A visitor can deliberately pin even the exact recommended coordinates.
  // Keep that choice with the view, independent of the clock and active peak.
  let followsPeaks = false;
  let placement;
  let edit;

  // Preview with the real observer. Links, recovery and the saved custom
  // shower keep the opening view until the visitor accepts the changes.
  function beginEdit() {
    edit = { view: captureView(), aimPending,
      requestedSpeed: shower.current.speed, changed: false };
  }

  function markEdited() {
    if (edit) edit.changed = true;
  }

  function finishEdit(accept) {
    const original = edit;
    edit = undefined;
    if (!original.changed) return;
    const { view } = original;
    if (!accept) {
      shower.select(view.shower, view.parameters, view);
      display['show-radiant'] = view.layers['show-radiant'];
      setObserver(view.location, view.followsPeaks);
      startAt(view.utc);
      restoreCamera(view.camera);
      core.time_speed = view.running ? 1 : 0;
      aimPending = original.aimPending;
    }
    return original;
  }

  let aimPending = false;

  function date() {
    return engine.MJD2date(core.observer.utc);
  }

  function location() {
    const { latitude, longitude, elevation } = core.observer;
    return { latitude: degrees(latitude), longitude: degrees(longitude), elevation, placeId };
  }

  const planningSite = () => planningPoint(location());

  function setObserver(site, follow = false) {
    const observer = core.observer;
    observer.latitude = site.latitude * radians;
    observer.longitude = site.longitude * radians;
    // New map pins and catalog cities have no surveyed elevation.
    observer.elevation = site.elevation ?? 0;
    placeId = site.placeId;
    followsPeaks = follow;
  }

  function applyLayers() {
    layers.terrain.select(options.panorama);
    layers.milkyWay.setMode(engine, options['milky-way']);
    layers.constellations(engine, display.constellations);
  }

  // Time and site changes invalidate every flight. A parameter edit only
  // invalidates queued work, so existing heads and trains run to completion.
  function refreshObserver() {
    engine._observer_update(core.observer.v, true);
    frame.reset();
  }

  function startAt(time) {
    core.observer.utc = engine.date2MJD(time);
    refreshObserver();
  }

  function scheduleAim() {
    core.observer.roll = 0;
    aimPending = true;
  }

  function startPeak(time) {
    markEdited();
    core.time_speed = 0;
    startAt(time);
    scheduleAim();
  }

  function viewPeak(time) {
    const target = planner.peakView(time);
    setObserver(target.site, true);
    startPeak(target.time);
  }

  function selectShower(id, year) {
    shower.select(id, {}, { year });
    core.bortle_index = Number(options.bortle);
    core.fov = viewFov.initial * radians;
    viewPeak();
  }

  function changeYear(year, source) {
    if (year === shower.current.year) return;
    shower.select(shower.id, shower.edits, { year, held: Object.keys(shower.edits) });
    // The timeline always compares years from the same place. Only the
    // map follows recommendations, until a visitor picks their own site.
    if (source === 'map' && followsPeaks) viewPeak();
    else startPeak(new Date(shower.activity.peak));
  }

  // A bare shower link always opens the same defaults, even in a running tab.
  function restoreDefault(id, year) {
    Object.assign(options, defaultViewSelects);
    Object.assign(display, defaultViewLayers);
    selectShower(id, year);
    applyLayers();
  }

  function restoreView(view) {
    shower.select(view.shower, view.parameters, view);
    setObserver(view.location, view.followsPeaks);
    Object.assign(options, view.selects);
    Object.assign(display, view.layers);
    core.bortle_index = Number(options.bortle);
    applyLayers();
    startAt(view.utc);
    core.time_speed = view.running ? 1 : 0;
    if (!view.camera) {
      core.fov = viewFov.initial * radians;
      scheduleAim();
      return;
    }
    restoreCamera(view.camera);
  }

  function stopPan() {
    // An immediate lookAt clears Stellarium's animation target. A drag on
    // its own updates the angles but leaves the target active next frame.
    const { yaw, pitch } = core.observer;
    aimPending = false;
    engine.lookAt(direction(yaw, pitch), 0);
  }

  function restoreCamera({ az, alt, roll, fov }) {
    aimPending = false;
    engine.lookAt(direction(az * radians, alt * radians), 0);
    core.observer.roll = roll * radians;
    core.fov = fov * radians;
  }

  function cameraState() {
    const { yaw, pitch, roll } = core.observer;
    return {
      camera: { az: wrap(yaw), alt: degrees(pitch), roll: wrap(roll + Math.PI) - 180, fov: degrees(core.fov) },
      running: core.time_speed !== 0,
    };
  }

  function captureView() {
    if (edit) return { ...edit.view, selects: { ...options } };
    return {
      shower: shower.id, utc: date(), location: location(),
      ...(followsPeaks && { followsPeaks }),
      ...(shower.current.year && { year: shower.current.year }),
      // Placement temporarily changes the camera and clock. Keep unrelated
      // changes (such as a panorama rollback) live in saved views.
      ...(placement ?? cameraState()),
      parameters: shower.parameters,
      ...(shower.held.length && { held: shower.held }),
      ...(shower.current.custom && { radiant: { ra: shower.current.ra, dec: shower.current.dec } }),
      selects: { ...options }, layers: { ...display },
    };
  }

  function radiant(time, source = shower.current) {
    const equatorial = radiantDirection(source, time);
    return engine.convertFrame(core.observer, 'ICRF', 'OBSERVED_GEOM', equatorial).slice(0, 3);
  }

  // Sample one instant for the sky, the arrival stream and the editor.
  // Engine coordinates are radians and metres, flight heights are km.
  function conditions(time, luminance) {
    const { observer } = core;
    const zhr = shower.rateAt(time);
    const viewing = calculateViewing({
      radiant: radiant(time),
      luminance,
      preset: shower.current,
      zhr,
      atmosphere: { latitude: observer.latitude, longitude: observer.longitude, utc: time / 1000 },
      elevation: observer.elevation / 1000,
      horizonZ: engine._prototype_horizon_height(),
      display: { limitingMagnitude: options['limiting-magnitude'],
        showTrains: display['show-trains'] },
    });
    return { viewing, zhr };
  }

  const planner = createObservingPlanner({ engine, shower, location: planningSite, date });
  return {
    get followsPeaks() { return followsPeaks; },
    beginEdit, finishEdit, planner, planningSite, changeYear, viewPeak,
    date, location, radiant, conditions, options, selectShower, restoreDefault, restoreView, captureView,
    aimIfPending(aspect, duration, framingBounds) {
      if (!aimPending) return false;
      aimPending = false;
      const local = radiant(date().getTime());
      const center = aimAtShower({
        radiant: engine.convertFrame(core.observer, 'OBSERVED_GEOM', 'OBSERVED', local),
        aboveHorizon: local[2] >= engine._prototype_horizon_height(),
        aspect, fov: core.fov, ...framingBounds(),
      });
      engine.lookAt(center, edit ? 0 : duration);
      return true;
    },
    beginPlacement() {
      placement = cameraState();
      stopPan();
      core.time_speed = 0;
      frame.suspendMeteors();
    },
    panToRadiant(observed, duration) {
      engine.lookAt(observed, duration);
      return stopPan;
    },
    finishPlacement(create, radiant) {
      const view = placement;
      placement = undefined;
      frame.resumeMeteors();
      if (!radiant) {
        restoreCamera(view.camera);
        core.time_speed = view.running ? 1 : 0;
        return;
      }
      markEdited();
      if (create) {
        shower.select(customId, {}, { radiant, utc: date() });
        followsPeaks = false;
      } else {
        shower.reconfigure(radiant, date(), edit?.requestedSpeed);
      }
      display['show-radiant'] = true;
      core.time_speed = 0;
      aimPending = false;
      frame.reset();
    },
    editShower(key, value) {
      markEdited();
      const wasModified = shower.modified;
      shower.edit(key, value);
      if (edit && key === 'speed') edit.requestedSpeed = value;
      // Returning the last control to its preset also retires any custom
      // flights and trains that are still visible.
      if (wasModified && !shower.modified) frame.reset();
      else frame.clearPending();
    },
    resetShower() {
      markEdited();
      shower.reset();
      frame.reset();
    },
    // Pins and searches preserve even sub-second UTC and the running clock.
    changeLocation(site) {
      markEdited();
      setObserver(site);
      refreshObserver();
      scheduleAim();
    },
    changeTime(time, requestedSpeed) {
      if (!Number.isFinite(time.getTime())) return;
      core.time_speed = 0;
      markEdited();
      if (time.getTime() === date().getTime()) return;
      if (shower.current.custom) shower.reconfigure(shower.current, time, requestedSpeed);
      startAt(time);
    },
    setLight(level) {
      options.bortle = level;
      options['limiting-magnitude'] = 'auto';
      core.bortle_index = Number(level);
      frame.clearPending();
    },
    setPanorama(id) {
      options.panorama = id;
      layers.terrain.select(id);
    },
    setConstellations(enabled) {
      display.constellations = enabled;
      layers.constellations(engine, enabled);
    },
  };
}
