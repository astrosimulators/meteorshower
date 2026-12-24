// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { createShowerState } from '../site/showers/shower-state.js';
import { createShowerDraft } from '../site/ui/shower-draft.js';
import { makeViewLink, readViewLink } from '../site/ui/view-link.js';
import { defaultViewLayers, defaultViewSelects } from '../site/view-settings.js';
import { createViewerSession } from '../site/viewer-session.js';
import { candidateSites, sites } from '../site/sky/observing-sites.js';
import { radians } from '../site/math.js';

// Stand in for the renderer. Verify exactly which operations invalidate live
// meteors, independently of worker timing and the number of visible flights.
const calls = [];
const frame = {
  suspendMeteors() { calls.push('suspend'); },
  resumeMeteors() { calls.push('resume'); },
  reset() { calls.push('reset'); },
  clearPending() { calls.push('pending'); },
};
const observer = { yaw: 0, pitch: 0, roll: 0 };
const core = { observer };
const engine = {
  core,
  observer: { clone: () => ({ destroy() {} }) },
  getObj: () => ({ getInfo: () => [0, 0, -1], destroy() {} }),
  MJD2date: time => new Date(time),
  date2MJD: date => Number(date),
  _prototype_skyglow: () => 0,
  HEAPF64: new Float64Array(1 + 4 * candidateSites.length),
  _malloc: () => 8,
  _prototype_night_alloc: () => 1,
  _prototype_night_light() {},
  _prototype_night_refine() {},
  _free() {},
  _prototype_horizon_height: () => -0.013,
  _prototype_sun_altitude: () => -1,
  _prototype_radiant_height: () => 1,
  _observer_update() {},
  convertFrame: (...args) => args.at(-1),
  lookAt([x, y, z]) {
    observer.yaw = Math.atan2(y, x);
    observer.pitch = Math.atan2(z, Math.hypot(x, y));
  },
};
const shower = createShowerState();
const display = { ...defaultViewLayers };
const layers = { terrain: { select() {} }, constellations() {}, milkyWay: { setMode() {} } };
const session = createViewerSession({ engine, shower, layers, display, frame });
const expect = (...expected) => assert.deepEqual(calls.splice(0), expected);

// On January 15 the next Quadrantids are a year later than the other two.
// Neither the simulation clock nor the last selected year sets this date.
const now = Date.now;
Date.now = () => Date.UTC(2027, 0, 15);
session.restoreDefault('perseids');
assert.equal(shower.current.year, 2027);
assert.deepEqual(shower.annualSelection, { upcoming: 2027, isUpcoming: true });
// The clock, activity readout, field and solver must describe one instant.
const firstSite = session.location();
const instant = session.date().getTime();
const dark = session.conditions(instant, 0.00025);
assert.equal(dark.zhr, shower.rateAt(instant));
assert.equal(dark.viewing.flight.entry, shower.current.speed);
assert.equal(dark.viewing.flight.elevation, observer.elevation / 1000);
assert.equal(dark.viewing.flight.horizonZ, -0.013);
assert.deepEqual(dark.viewing.flight.atmosphere,
  { latitude: observer.latitude, longitude: observer.longitude, utc: instant / 1000 });
assert.equal(dark.viewing.flight.radiant, dark.viewing.radiant);
assert.equal(dark.viewing.flight.showTrains, display['show-trains']);
const bright = session.conditions(instant, 0.01);
assert.equal(bright.zhr, dark.zhr);
assert.equal(bright.viewing.field, dark.viewing.field);
assert.ok(bright.viewing.rate < dark.viewing.rate);

assert.equal(session.aimIfPending(0.5, 0, () => ({ top: 0.2, bottom: 0.8 })), true);
assert.equal(session.aimIfPending(0.5, 0), false);
session.changeLocation({ latitude: 32.01234, longitude: 128, placeId: 42 });
assert.equal(+session.date(), instant);
assert.equal(session.location().placeId, 42);
assert.equal(session.location().elevation, 0);
session.setLight('6');
session.setConstellations(true);
session.setPanorama('guereins');
session.editShower('zhr', 123);
expect('reset', 'reset', 'pending', 'pending');
const annual = session.captureView();
session.changeYear(2036, 'map');
assert.equal(shower.current.year, 2036);
assert.equal(session.date().getUTCFullYear(), 2036);
assert.equal(+session.date(), shower.activity.peak);
assert.deepEqual(session.location(), annual.location);
assert.deepEqual(shower.parameters, annual.parameters);
assert(shower.modified);
assert.equal(shower.option('perseids').year, 2036);
assert.equal(shower.option('quadrantids').year, 2028);
assert.equal(shower.option('geminids').year, 2027);
session.changeYear(2036, 'map');
assert.throws(() => session.changeYear(2101, 'timeline'), RangeError);
assert.equal(shower.current.year, 2036);
expect('reset');
session.editShower('zhr', shower.reference.zhr);
assert.equal(shower.modified, false);
assert.deepEqual(shower.annualSelection, { upcoming: 2027, isUpcoming: false });
expect('reset');
session.editShower('zhr', 123);
expect('pending');
session.selectShower('leonids-2001');
session.selectShower('leonids-1966');
assert.equal(shower.annualSelection, null);
assert.equal(session.options.bortle, '6');
assert.equal(core.fov, 120 * radians);
session.selectShower('perseids');
assert.equal(shower.current.year, 2027);
assert.deepEqual(session.location(), firstSite);
assert.deepEqual(session.options, annual.selects);
assert.equal(shower.modified, false);
expect('reset', 'reset', 'reset');

// A full link supersedes a pending preset aim. Its settings and edits must
// survive later mutations of the live session.
annual.running = true;
annual.camera = { az: 45, alt: 50, roll: -12, fov: 91 };
session.restoreView(annual);
assert.equal(session.aimIfPending(2, 0), false);
assert.equal(core.time_speed, 1);
const camera = session.captureView().camera;
for (const key of Object.keys(camera)) assert(Math.abs(camera[key] - annual.camera[key]) < 1e-8);
session.editShower('zhr', 0);
session.resetShower();
assert.deepEqual(session.captureView().camera, camera);
assert.deepEqual(session.location(), annual.location);
assert.deepEqual(annual.parameters, { zhr: 123, r: shower.presets.perseids.r });
assert.equal(shower.modified, false);
expect('reset', 'pending', 'reset');

// A site preview must leave a shared running clock running, without even
// rounding the engine's sub-millisecond value through a JavaScript Date.
observer.utc += 12.125;
const runningTime = observer.utc;
session.beginEdit();
session.changeLocation(sites.guereins);
session.finishEdit(true);
assert.equal(observer.utc, runningTime);
assert.equal(core.time_speed, 1);
expect('reset');

// Seek back to the start after the running clock has advanced.
observer.utc += 60_000;
session.changeTime(annual.utc);
session.changeTime(annual.utc);
assert.equal(core.time_speed, 0);
assert.deepEqual(session.date(), annual.utc);
expect('reset');
session.restoreDefault('leonids-1966');
const summit = session.location();
session.changeLocation(summit);
assert(summit.elevation > 0);
assert.deepEqual(session.location(), summit, 'Reconfirming a preset site must preserve its elevation');
session.selectShower('geminids');
assert.equal(+session.date(), shower.activity.peak);
assert.equal(session.location().longitude, session.planner.peakView().site.longitude);
assert.deepEqual(display, defaultViewLayers);
assert.deepEqual(session.options, defaultViewSelects);
assert.equal(annual.layers.constellations, true);
assert.equal(annual.selects.bortle, '6');
expect('reset', 'reset', 'reset');
// Placement is transactional, including a running sky, panning while
// trying a candidate and time or site changes after confirmation.
session.restoreView(annual);
const saved = session.captureView();
session.beginPlacement();
observer.pitch = 0;
assert.equal(core.time_speed, 0);
session.setPanorama('atlantic-cliffs');
assert.deepEqual(session.captureView(), { ...saved, selects: { ...saved.selects, panorama: 'atlantic-cliffs' } });
session.finishPlacement(true, null);
assert.equal(core.time_speed, 1);
assert.equal(shower.id, annual.shower);
assert.equal(session.captureView().camera.alt, saved.camera.alt);
expect('reset', 'suspend', 'resume');
const radiant = { ra: 120.5, dec: 33 };
session.beginPlacement();
session.finishPlacement(true, radiant);
session.editShower('speed', 15);
session.editShower('zhr', 0);
session.changeLocation(summit);
assert.deepEqual(session.date(), saved.utc);
session.changeTime(new Date('2026-04-01T10:48Z'));
assert.equal(core.time_speed, 0);
assert.deepEqual(session.captureView().radiant, radiant);
assert.deepEqual(shower.parameters, { zhr: 0, r: 2.2, speed: 15 });
expect('suspend', 'resume', 'reset', 'pending', 'pending', 'reset', 'reset');
// In polar daylight even a different radiant has no night to sample.
const sunAltitude = engine._prototype_sun_altitude;
engine._prototype_sun_altitude = () => 1;
const polarDay = () => assert.equal(session.planner.timeline(assert.fail).night, null);
polarDay();
display['show-radiant'] = false;
session.beginPlacement();
session.finishPlacement(false, null);
assert(!display['show-radiant']);
session.beginPlacement();
session.finishPlacement(false, { ra: 0, dec: 90 });
assert(display['show-radiant']);
expect('suspend', 'resume', 'suspend', 'resume', 'reset');
polarDay();
engine._prototype_sun_altitude = sunAltitude;
// A sky pick inside the editor belongs to the same preview. Discarding
// it restores both the original parameters and the original marker setting.
display['show-radiant'] = false;
const customView = session.captureView();
session.beginEdit();
session.editShower('speed', 13);
session.beginPlacement();
session.finishPlacement(false, radiant);
assert.equal(shower.current.speed, 13);
assert.equal(shower.current.ra, radiant.ra);
assert(display['show-radiant']);
assert.deepEqual(session.captureView(), customView);
session.finishEdit(false);
assert.deepEqual(session.captureView(), customView);
expect('pending', 'suspend', 'resume', 'reset', 'reset');
session.selectShower('perseids');
assert.deepEqual(session.location(), firstSite);
assert(!('speed' in shower.parameters));
assert(!('radiant' in session.captureView()));
expect('reset');

// Two open sessions can each retain their camera. Saving a stale view
// must never undo the other tab's later save or removal.
let stored = '#invalid';
const host = { localStorage: {
  getItem() { return stored; },
  setItem(_key, hash) { stored = hash; },
} };
const draft = () => createShowerDraft(shower.presets, host);
const link = view => makeViewLink('https://example.org/', view, shower.presets).hash;
const first = link(customView);
const second = link({ ...customView, parameters: { ...customView.parameters, zhr: 123 } });
const a = draft();
assert(!a.exists);
a.claim();
a.remember(first);
const b = draft();
b.open(second);
b.remember(second);
assert.equal(stored, first, 'A shared shower does not take over the draft');
assert.equal(b.resume().parameters.zhr, 0);
b.remember(second);
a.remember(link({ ...customView, camera }));
assert(!a.owned);
assert.equal(stored, second);
assert.equal(a.resume().parameters.zhr, 123);
stored = null;
a.remember(first);
assert.equal(a.resume(), null);
assert.equal(stored, null);
stored = link(annual);
assert(!b.exists, 'A preset cannot become the personal shower');
for (const storage of [
  { get localStorage() { throw Error('Storage disabled'); } },
  { localStorage: { getItem() { return null; }, setItem() { throw Error('Quota'); } } },
]) {
  const local = createShowerDraft(shower.presets, storage);
  local.claim();
  local.remember(second);
  local.open(link(annual));
  assert(!local.owned && local.exists);
  assert.equal(local.resume().parameters.zhr, 123);
}

// A year change carries only actual edits. Each new reference supplies its
// own default peak. A nearby seek round-trips with just its instant.
session.restoreDefault('perseids', 2026);
session.editShower('r', 2.7);
session.changeYear(2028, 'timeline');
assert.deepEqual(shower.parameters, { zhr: 275, r: 2.7 });
assert.deepEqual(shower.edits, { r: 2.7 });
session.editShower('zhr', 0);
session.changeYear(2021, 'timeline');
assert.deepEqual(shower.parameters, { zhr: 0, r: 2.7 });
session.resetShower();
assert.deepEqual(shower.parameters, { zhr: 172, r: 2.2 });
assert(!shower.modified);
for (const time of shower.activity.peaks) {
  session.changeLocation(sites.guereins);
  session.changeTime(new Date(time + 60000));
  const view = session.captureView();
  assert.deepEqual(readViewLink(link(view), shower.presets).utc, view.utc);
  session.selectShower('leonids-1966');
  session.restoreView(view);
  assert.equal(session.date().getTime(), time + 60000);
  assert.equal(session.conditions(time, 0.00025).zhr, shower.rateAt(time));
  assert.equal(shower.modified, false);
}
session.changeYear(2029, 'timeline');
assert.equal(shower.current.zhr, 100);
session.selectShower('geminids');
assert.equal(shower.current.year, 2027);
assert.deepEqual(shower.parameters, { zhr: 150, r: 2.6 });
assert.equal(shower.option('perseids').zhr, 120);

// A dated preset and a complete view each pin only the active return.
session.restoreDefault('perseids', 2016);
assert.equal(shower.current.year, 2016);
assert.equal(shower.option('quadrantids').year, 2028);
session.restoreView(annual);
assert.equal(shower.current.year, annual.year);
assert.equal(shower.option('quadrantids').year, 2028);
Date.now = () => Date.UTC(2027, 7, 20);
assert.equal(shower.option('perseids').year, 2027);
assert.deepEqual(shower.annualSelection, { upcoming: 2028, isUpcoming: false });
session.selectShower('quadrantids');
assert.equal(shower.option('perseids').year, 2028);
assert.equal(shower.option('perseids').zhr, 275);
// Passing through a matching default must preserve the same edit, even
// across a share. Reset intentionally releases that override.
session.restoreDefault('perseids', 2026);
session.editShower('zhr', 120);
session.changeYear(2027, 'timeline');
assert(shower.changed && !shower.modified);
// Year, pin, time and parameters can all change in previews.
// A pending edit must never leak to recovery, a saved draft or the URL.
const opening = session.captureView();
session.beginEdit();
session.changeYear(2021, 'timeline');
const otherPeak = shower.activity.peaks.at(-1);
session.changeTime(new Date(otherPeak));
session.changeLocation(summit);
assert.equal(+session.date(), otherPeak);
session.editShower('r', 3);
assert.deepEqual(session.location(), summit);
assert.equal(shower.current.year, 2021);
assert.deepEqual(session.captureView(), opening);
session.finishEdit(false);
assert.deepEqual(session.captureView(), opening);
assert(shower.changed && !shower.modified);
const heldLink = link(session.captureView());
assert(heldLink.includes('held=zhr'));
session.restoreView(readViewLink(heldLink, shower.presets));
// Reset can be the first edit. Cancel must restore even a held override
// whose numeric value happens to match this year's preset.
session.beginEdit();
session.resetShower();
assert(!shower.changed);
assert.equal(link(session.captureView()), heldLink);
session.finishEdit(false);
assert.deepEqual(shower.held, ['zhr']);
assert(!shower.isModified('zhr'));
session.beginEdit();
session.changeYear(2028, 'timeline');
assert.equal(session.captureView().year, 2027);
session.finishEdit(true);
assert.equal(session.captureView().year, 2028);
assert.equal(shower.current.zhr, 120);
assert(shower.isModified('zhr') && !shower.isModified('r'));
session.beginEdit();
session.resetShower();
assert.equal(shower.current.zhr, 275);
assert.equal(session.captureView().parameters.zhr, 120);
session.finishEdit(true);
assert.equal(session.captureView().parameters.zhr, 275);
assert.equal(shower.current.year, 2028);
assert(!shower.changed);
// Site selection and time selection are independent, including for
// shared views, canceled edits and custom observations.
const decode = hash => readViewLink(hash, shower.presets);
session.restoreDefault('leonids-1966');
const mainView = link(session.captureView());
assert(decode(mainView).followsPeaks);
for (const [key, value] of new URLSearchParams(mainView.slice(1))) {
  assert.equal(decode(mainView + '&' + key + '=' + encodeURIComponent(value)), null, key);
}
assert.equal(decode(mainView + '&follow=peaks'), null);
assert.equal(decode(mainView.replace('follow=peaks', 'follow=bad')), null);
assert.equal(decode(link(customView) + '&follow=peaks'), null);
assert.doesNotMatch(mainView, /[&?](site|peak|timing)=/);
const manualTime = new Date(+session.date() + 3612345);
session.changeTime(manualTime);
session.changeLocation(sites.guereins);
assert.deepEqual(session.date(), manualTime);
const manual = link(session.captureView());
session.restoreView(decode(mainView));
session.restoreView(decode(manual));
assert.deepEqual(session.date(), manualTime);
assert.equal(session.planningSite().latitude, sites.guereins.latitude);
session.beginEdit();
session.viewPeak(shower.activity.peak);
assert.deepEqual(session.location(), summit);
assert.equal(+session.date(), shower.activity.peak);
assert.equal(link(session.captureView()), manual);
session.finishEdit(false);
assert.equal(link(session.captureView()), manual);
// Identical coordinates can carry different intent. A comparison on the
// timeline never pins the site, even if that year has a different winner.
session.selectShower('perseids', 2009);
assert(session.followsPeaks);
const recommendation = link(session.captureView());
const recommendedPoint = session.planningSite();
session.changeLocation(session.location());
const pinned = link(session.captureView());
assert.equal(recommendation.replace('&follow=peaks', ''), pinned);
for (const [address, automatic] of [[recommendation, true], [pinned, false]]) {
  session.restoreView(decode(address));
  assert.equal(session.followsPeaks, automatic);
  session.changeYear(2010, 'timeline');
  assert.equal(+session.date(), shower.activity.peak);
  assert.deepEqual(session.planningSite(), recommendedPoint);
  session.restoreView(decode(link(session.captureView())));
  assert.deepEqual(session.planningSite(), recommendedPoint);
  assert.equal(session.followsPeaks, automatic);
  session.beginEdit();
  if (automatic) session.changeLocation(summit);
  else session.viewPeak();
  session.finishEdit(false);
  assert.equal(session.followsPeaks, automatic);
  assert.deepEqual(session.planningSite(), recommendedPoint);
  session.changeYear(2009, 'map');
  assert.equal(+session.date(), shower.activity.peak);
  assert.equal(session.followsPeaks, automatic);
}
for (const peak of shower.activity.peaks) {
  session.beginEdit();
  session.viewPeak(peak);
  assert.equal(+session.date(), peak);
  session.finishEdit(true);
  assert(session.followsPeaks);
}
assert.throws(() => session.viewPeak(123), /Unknown peak/);
session.beginEdit();
session.viewPeak();
session.changeLocation(summit);
session.finishEdit(true);
assert(!session.followsPeaks);
assert.equal(+session.date(), shower.activity.peak);
// The live custom model obeys the speed ceiling through a date preview.
session.restoreView(customView);
const initialDate = new Date('2001-11-18T20:24Z');
session.changeTime(initialDate);
const maximum = shower.current.limits.speed.max;
session.editShower('speed', maximum);
session.beginEdit();
const shifted = new Date('2002-05-18T20:24Z');
session.changeTime(shifted, maximum);
assert(shower.current.limits.speed.max < maximum);
assert.equal(shower.current.speed, shower.current.limits.speed.max);
assert.equal(session.captureView().parameters.speed, maximum);
session.changeTime(initialDate, maximum);
assert.equal(shower.current.speed, maximum);
session.finishEdit(false);
session.restoreView(customView);
// A valid instant must still share and restore after crossing the date
// line, even when the new local evening falls outside the calendar.
for (const [at, longitude] of [['1600-01-01T12:00Z', 170], ['2400-01-01T12:00Z', -170]]) {
  const utc = new Date(at);
  session.changeLocation({ latitude: 0, longitude });
  session.changeTime(utc);
  session.changeLocation({ latitude: 0, longitude: -longitude });
  session.restoreView(decode(link(session.captureView())));
  assert.deepEqual(session.date(), utc);
  assert.equal(session.planningSite().longitude, -longitude);
}
session.restoreView(customView);
assert.deepEqual(session.location(), customView.location);
assert.deepEqual(session.date(), customView.utc);
session.selectShower('leonids-1966');
assert.deepEqual(session.location(), summit);
Date.now = now;

console.log('Viewer transitions, partial invalidation, camera, time, and site restoration passed.');
