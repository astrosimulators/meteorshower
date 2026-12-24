// SPDX-License-Identifier: AGPL-3.0-only
import { radians } from '../math.js';
import { findNightWindow, observingBands, observingPeaks, radiantDirection } from './observing.js';
import { eventWindow, inCalendar, nightDate, solarMidnight, timeInNight } from './observing-date.js';
import { nightLight } from './night-light.js';
import { recommendedSite } from './site-selection.js';

// The pin, chart and shared address must describe the same site even
// when a pointer yields extra decimal places or has no surveyed height.
export function planningPoint(site) {
  return {
    latitude: Number(site.latitude.toFixed(6)),
    longitude: Number(site.longitude.toFixed(6)),
    elevation: site.elevation ?? 0, placeId: site.placeId,
  };
}

export function sameSite(a, b) {
  return a.latitude === b.latitude && a.longitude === b.longitude && a.elevation === b.elevation;
}

// Use a private observer to sample the sky without moving the live view.
function planningObserver(engine, site, time) {
  const observer = engine.observer.clone();
  observer.latitude = site.latitude * radians;
  observer.longitude = site.longitude * radians;
  observer.elevation = site.elevation;
  observer.utc = engine.date2MJD(time);
  engine._observer_update(observer.v, false);
  return observer;
}

function* solarWindow(engine, { site, reference }) {
  const observer = planningObserver(engine, site, reference);
  const sun = engine.getObj('NAME Sun');
  try {
    const height = time => engine._prototype_sun_altitude(observer.v, sun.v, engine.date2MJD(time)) / radians;
    return yield* findNightWindow(reference, height);
  } finally {
    sun.destroy();
    observer.destroy();
  }
}

function radiantHeight(engine, observer, source) {
  return time => engine._prototype_radiant_height(observer.v, engine.date2MJD(time),
    ...radiantDirection(source, time));
}

function* visibility(engine, { bounds, request }) {
  const { site, source, calendarNight } = request;
  const observer = planningObserver(engine, site, bounds.start);
  const sun = calendarNight ? null : engine.getObj('NAME Sun');
  try {
    const altitude = sun && (time => engine._prototype_sun_altitude(observer.v, sun.v, engine.date2MJD(time)));
    return yield* observingBands(bounds, radiantHeight(engine, observer, source), altitude);
  } finally {
    sun?.destroy();
    observer.destroy();
  }
}

function* sampleNight(engine, plan) {
  const { request } = plan;
  if (plan.bounds === undefined) plan.bounds = yield* solarWindow(engine, request);
  if (!plan.bounds) return null;
  plan.visibility = yield* visibility(engine, plan);
  if (plan.light) return { light: plan.light };
  const observer = planningObserver(engine, request.site, plan.bounds.start);
  try {
    return yield* nightLight(engine, observer, plan.bounds);
  } finally {
    observer.destroy();
  }
}

// Key the actual solar bounds, even for a cursor inside a previously
// extended chart. A fresh link and reopening must select the same view.
function windowKey({ site, calendarNight, reference }, bounds) {
  const dates = calendarNight ? [reference] : [bounds.start, bounds.end];
  return [site.latitude, site.longitude, site.elevation, ...dates].join('/');
}

function radiantKey({ ra, dec, epoch, radiantDrift }) {
  return [ra, dec, epoch, ...(radiantDrift ?? [])].join('/');
}

// One active computation. Keep only completed, language-independent
// samples for the six most recent windows, never observers or iterators.
export function createObservingPlanner({ engine, shower, location, date }) {
  const recent = new Map();
  let active;
  let frame = null;
  let peakActivity;
  let coverage;
  const recommendations = new Map();

  function peaks() {
    // Both pinned and recommended maps request new geometry. Release the
    // prior year's grid before publishing peaks or allocating site samples.
    if (active && active.request.activity !== shower.activity) cancel();
    if (peakActivity !== shower.activity) {
      recommendations.clear();
      coverage = observingPeaks(engine, shower);
      peakActivity = shower.activity;
    }
    return coverage;
  }

  function cancel() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    active?.steps?.return();
    active = undefined;
  }

  function stop() {
    cancel();
    recent.clear();
  }

  function select(site, time, evening) {
    const calendarNight = !shower.hasPeaks;
    const dateKey = calendarNight && (evening?.date ?? nightDate(time, site.longitude));
    const reference = calendarNight ? solarMidnight(dateKey, site.longitude) : time;
    const request = { site, reference, calendarNight, activity: shower.activity, source: shower.current };
    const direction = radiantKey(request.source);
    // An adjacent longitude can put a valid custom instant outside the calendar.
    let proposed;
    if (!calendarNight) proposed = eventWindow(shower.activity, site.longitude, reference);
    else if (!inCalendar(dateKey)) proposed = null;
    const key = windowKey(request, proposed);
    if (active?.key === key && active.direction === direction && active.request.activity === request.activity) return;
    cancel();
    const cached = recent.get(key);
    if (cached) {
      recent.delete(key);
      recent.set(key, cached);
    }
    const bounds = cached ? cached.bounds : proposed;
    active = { request, key, direction, bounds };
    if (bounds === null) return;
    if (cached?.direction === direction) {
      active.bands = cached.bands;
      return;
    }
    // A new radiant over the same sky needs only new visibility windows.
    active.light = cached?.bands.light;
    active.steps = sampleNight(engine, active);
  }

  function step() {
    const { value, done } = active.steps.next();
    if (value) {
      active.bands = { ...active.visibility, ...value };
    }
    if (!done) return;
    active.steps = null;
    const { key, bounds, direction, bands } = active;
    recent.set(key, { bounds, direction, bands });
    if (recent.size > 6) recent.delete(recent.keys().next().value);
  }

  function schedule() {
    if (frame === null && (active.steps || peakActivity !== shower.activity)) {
      frame = requestAnimationFrame(advance);
    }
  }

  function advance() {
    frame = null;
    const deadline = performance.now() + 1.5;
    peaks();
    if (!active) return;
    while (active.steps && performance.now() < deadline) step();
    if (active.steps) schedule();
    else if (active.onReady) {
      const { onReady } = active;
      active.onReady = null;
      onReady();
    }
  }

  function prepare() {
    select(location(), date().getTime());
    schedule();
  }

  function timeline(onReady, evening) {
    const time = date().getTime();
    select(location(), time, evening);
    // On demand, advance the same warm-up to its first usable grid.
    // The remaining diffuse integrals stay on the normal frame budget.
    while (active.steps && !active.bands) step();
    if (active.steps) {
      active.onReady = onReady;
      schedule();
    }
    const { bounds: night, bands, request } = active;
    return {
      peaks: peaks(),
      night, bands, artificial: engine._prototype_skyglow(),
      time: evening ? timeInNight(night, request.reference, evening.solarTime) : time,
    };
  }

  // A curated viewpoint is specific to the main peak. Rank other peaks
  // independently, and only when the visitor requests that view.
  function peakView(time = shower.activity.peak) {
    const peak = peaks().find(candidate => +candidate.date === time);
    if (!peak) throw Error('Unknown peak for this shower');
    if (!recommendations.has(time)) {
      const preset = time === shower.activity.peak && shower.reference.observer;
      recommendations.set(time, preset || recommendedSite(engine, peak, shower.reference.r));
    }
    return { site: recommendations.get(time), time: peak.date };
  }

  return { prepare, stop, timeline, peakView, peaks };
}
