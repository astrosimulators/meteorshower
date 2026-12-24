// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { checkNightCalendar, mapReady, pickMapPoint } from './planning-helpers.mjs';

// Use the packaged ephemeris and natural background, independently of
// the session's current camera, location and light pollution.
export async function checkSuggestedSites({ evaluate }) {
  const result = await evaluate(`(async () => {
    const { createShowerState } = await import('./showers/shower-state.js');
    const { firstYear, lastYear, isAnnual } = await import('./showers/annual.js');
    const { createObservingPlanner } = await import('./sky/observing-planner.js');
    const { candidateSites } = await import('./sky/observing-sites.js');
    const { peakLuminances } = await import('./sky/night-light.js');
    const { observingPeaks, peakObstruction, peakRadiantAltitude } = await import('./sky/observing.js');
    const shower = createShowerState();
    const planner = createObservingPlanner({ engine, shower });
    const observer = () => {
      const { latitude, longitude, elevation, utc } = engine.observer;
      return [latitude, longitude, elevation, utc];
    };
    const initial = observer();
    const stats = {};
    let events = 0;
    let count = 0;
    let secondary = 0;
    function verifyPeaks() {
      const main = planner.peakView();
      if (+main.time !== shower.activity.peak) throw Error('Wrong primary peak');
      for (const peak of observingPeaks(engine, shower)) {
        const target = planner.peakView(+peak.date);
        if (+target.time !== +peak.date || peakObstruction(peak, target.site)) {
          throw Error(shower.id + ' ' + peak.date + ' ' + target.site.name);
        }
        if (+target.time !== +main.time) {
          if (!candidateSites.includes(target.site)) throw Error(shower.id);
          secondary++;
        }
        count++;
      }
      return main.site;
    }
    for (const id of Object.keys(shower.presets)) {
      if (!isAnnual(id)) {
        shower.select(id);
        if (verifyPeaks() !== shower.reference.observer) throw Error(id);
        events++;
        continue;
      }
      const sites = new Set();
      let minAltitude = 90;
      for (let year = firstYear; year <= lastYear; year++) {
        shower.select(id, {}, { year });
        const site = verifyPeaks();
        const peak = observingPeaks(engine, shower).find(p => +p.date === shower.activity.peak);
        if (!candidateSites.includes(site)) throw Error(id + ' ' + year);
        sites.add(site.name);
        minAltitude = Math.min(minAltitude, peakRadiantAltitude(peak, site));
        if (year === 2028) {
          const forward = peakLuminances(engine, peak.date, candidateSites);
          const reverse = peakLuminances(engine, peak.date, [...candidateSites].reverse()).reverse();
          if (!forward.every((l, i) => Number.isFinite(l) && l > 0 && Math.abs(l - reverse[i]) < 1e-7 * l)) {
            throw Error('Site lighting depends on candidate order ' + JSON.stringify({forward, reverse}));
          }
          shower.edit('r', 4);
          shower.edit('zhr', 0);
          if (createObservingPlanner({ engine, shower }).peakView().site !== site) throw Error('Edits changed site for ' + id);
        }
      }
      stats[id] = { sites: sites.size, minAltitude, years: lastYear - firstYear + 1 };
    }
    planner.stop();
    return { initial, final: observer(), stats, events, count, secondary };
  })()`);
  assert.deepEqual(result.final, result.initial);
  assert.equal(result.events, 18);
  assert.equal(result.count, 3 * 201 + result.events + result.secondary);
  assert(result.secondary >= 28);
  assert.equal(Object.keys(result.stats).length, 3);
  for (const { sites, years, minAltitude } of Object.values(result.stats)) {
    assert(sites > 1 && years === 201 && minAltitude > 0);
  }
  console.log('Recommended sites passed for', result.count, 'peaks', result.stats);
}

// A card chooses an observation. A map pin changes only place, a chart
// target changes only time. Only the accepted view can reach a share link.
export async function checkLocationPolicy({ openView, evaluate, waitFor }, width, height, language) {
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const view = async () => new URLSearchParams(await evaluate('location.hash.slice(1)'));
  const checkHint = async (selector, english, chinese) => {
    const result = await evaluate(`(() => {
      const element = document.querySelector('${selector}');
      const range = document.createRange();
      range.selectNodeContents(element);
      const bounds = element.parentElement.getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return {
        touch: matchMedia('(pointer: coarse)').matches, label: element.textContent,
        fits: range.getClientRects().length === 1 && text.left >= bounds.left - 1 && text.right <= bounds.right + 1,
      };
    })()`);
    assert.equal(result.label, language === 'en'
      ? (result.touch ? 'Tap ' : 'Click ') + english
      : (result.touch ? '点按' : '点击') + chinese);
    assert(result.fits, result.label);
  };
  const checkSinglePeakHint = () => checkHint('#map-site-heading', 'Peak to auto-select site and time', '峰值，自动选择地点和时间');
  const coords = params => ['lat', 'lon', 'elevation'].map(key => params.get(key));
  const map = async () => {
    await click('#open-peak-map');
    await waitFor(mapReady);
  };
  const choose = index => click('#map-peaks button:nth-child(' + index + ')');
  const select = async id => {
    await click('#open-showers');
    await click('[data-preset=' + id + ']');
  };
  const feedback = () => evaluate(`(() => {
    const status = document.getElementById('sky-status');
    const notice = document.getElementById('event-note');
    const probe = document.createElement('span');
    probe.style.color = 'var(--edited)';
    document.body.append(probe);
    const amber = getComputedStyle(probe).color;
    probe.remove();
    return notice.textContent && notice.textContent.endsWith(status.textContent) &&
      [status, notice].every(el => getComputedStyle(el).color === amber);
  })()`);
  const marker = () => evaluate(`(() => {
    const shown = id => document.getElementById(id).getClientRects().length === 1;
    const caption = document.getElementById('map-location');
    const probe = document.createElement('span');
    probe.style.color = 'var(--edited)';
    document.body.append(probe);
    const amber = getComputedStyle(caption).color === getComputedStyle(probe).color;
    probe.remove();
    return [shown('map-recommended-pin'), shown('map-target-pin'), amber];
  })()`);
  const state = () => evaluate(`(() => {
    const cards = [...document.querySelectorAll('#map-peaks button')];
    const target = cards.find(card => card.ariaCurrent === 'true');
    const time = document.getElementById('map-time').dateTime;
    const pin = document.getElementById('map-location').textContent;
    if (target && Math.abs(Date.parse(time) - Number(target.dataset.peak)) >= 1000) throw Error('Wrong time');
    return { peak: cards.indexOf(target) + 1, pin, time };
  })()`);
  await openView(width, height, language, 'perseids&year=2009');
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  const opening = await view();
  assert.equal(opening.get('follow'), 'peaks');
  await click('#open-showers');
  for (const size of [16, 20]) {
    await evaluate(`document.documentElement.style.fontSize = '${size}px'`);
    await checkHint('.shower-option[aria-current] small', 'this row to change year or time', '此行更改年份或时间');
  }
  await evaluate("document.documentElement.style.removeProperty('font-size')");
  assert.equal(await evaluate("document.querySelectorAll('.shower-option small').length"), 1);
  await click('#shower-menu .dialog-close');
  await map();
  await checkNightCalendar(evaluate, language, 'shower-year');
  assert.equal((await state()).peak, 3);
  assert.deepEqual(await marker(), [true, false, false]);
  // Choosing the very same coordinates counts as a pin. Only a deliberate
  // card tap can resume recommendations, even at the same instant.
  await evaluate(`document.getElementById('world-map').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
  assert.deepEqual(await marker(), [false, true, false]);
  assert.equal((await state()).peak, 0);
  await choose(3);
  assert.equal((await state()).peak, 3);
  assert.deepEqual(await marker(), [true, false, false]);
  await choose(2);
  assert.deepEqual(await marker(), [true, false, true]);
  const second = await state();
  assert.equal(second.peak, 2);
  assert.equal(second.pin, language === 'en' ? 'Xinglong' : '兴隆观测站');
  assert.equal(second.time, '2009-08-12T18:45:00.000Z');
  assert(!await feedback());
  assert.deepEqual(await view(), opening);
  await click('#calendar-next');
  await waitFor(mapReady);
  assert.equal(await evaluate("document.querySelector('#peak-map #shower-year').value"), '2010');
  const nextYear = await state();
  assert.equal(nextYear.peak, 1);
  await checkSinglePeakHint();
  assert.deepEqual(await marker(), [true, false, nextYear.pin !== second.pin]);
  await click('#peak-map .edit-cancel');
  assert.deepEqual(await view(), opening);
  assert(!await feedback());
  await map();
  assert.equal((await state()).peak, 3);
  await choose(2);
  await click('#peak-map .edit-done');
  const accepted = await view();
  assert(await feedback());
  assert.equal(accepted.get('utc'), second.time);
  assert.notDeepEqual(coords(accepted), coords(opening));
  await openView(width, height, language, accepted.toString().slice('shower='.length));
  assert.deepEqual(coords(await view()), coords(accepted));
  await map();
  assert.deepEqual(await state(), second);
  await click('#peak-map .edit-done');
  await click('#open-night-time');
  await click('#calendar-next');
  await click('#night-time .edit-done');
  const compared = await view();
  assert.deepEqual(coords(compared), coords(accepted));
  assert.equal(compared.get('utc'), nextYear.time);
  assert.equal(compared.get('follow'), 'peaks');
  assert(!await feedback());
  await map();
  assert.deepEqual(await marker(), [true, false, false]);
  await click('#calendar-previous');
  await waitFor(mapReady);
  assert.equal((await state()).peak, 3);
  assert.deepEqual(await marker(), [true, false, true]);
  await click('#peak-map .edit-done');
  assert(await feedback());
  assert.deepEqual(coords(await view()), coords(opening));

  await map();
  await choose(2);
  await click('#peak-map .edit-done');
  await click('#open-night-time');
  await click('#night-targets button:first-child');
  await click('#night-time .edit-done');
  assert.deepEqual(coords(await view()), coords(accepted));
  assert.equal((await view()).get('utc'), '2009-08-12T08:06:00.000Z');
  assert(!await feedback());
  await map();
  assert.equal((await state()).peak, 0);
  await choose(3);
  const peak = await state();
  assert.equal(peak.time, opening.get('utc'));
  await pickMapPoint(evaluate, .5, .98);
  assert.equal((await state()).peak, 0);
  await click('#peak-map .edit-done');
  const manual = await view();
  assert(+manual.get('lat') < -80);
  assert.equal(manual.get('utc'), peak.time);
  assert(!manual.has('follow'));
  assert(!await feedback());
  await openView(width, height, language, manual.toString().slice('shower='.length));
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  await map();
  assert.deepEqual(await marker(), [false, true, false]);
  await choose(2);
  assert.deepEqual(await marker(), [true, false, true]);
  await evaluate(`document.querySelector('#peak-map .edit-cancel').click();
    document.getElementById('open-peak-map').click()`);
  await waitFor(mapReady);
  assert.deepEqual(await view(), manual);
  assert.deepEqual(await marker(), [false, true, false]);
  await evaluate(`{
    for (const step of ['next', 'previous', 'upcoming']) document.getElementById('calendar-' + step).click();
  }`);
  await waitFor(mapReady);
  assert.equal((await state()).peak, 0);
  assert.deepEqual(await marker(), [false, true, false]);
  assert.equal(await evaluate("document.querySelector('#peak-map #shower-year').value"), '2027');
  await checkSinglePeakHint();
  assert(!await feedback());
  await click('#peak-map .edit-done');
  assert(!await feedback());
  const next = await view();
  assert.deepEqual(coords(next), coords(manual));
  assert.equal(next.get('utc'), '2027-08-13T09:26:00.000Z');
  await click('#open-night-time');
  assert.equal(await evaluate("document.querySelector('#night-time #shower-year').value"), '2027');
  await click('#calendar-next');
  await click('#night-time .edit-cancel');
  assert.deepEqual(await view(), next);
  await select('leonids-1966');
  const storm = await view();
  assert.deepEqual(coords(storm), ['31.96', '-111.6', '2096']);
  if (coords(next).join() !== coords(storm).join()) assert(await feedback());
  await map();
  assert(await evaluate("document.getElementById('night-calendar').hidden"));
  assert.equal(await evaluate("document.querySelectorAll('.shower-option small').length"), 0);
  await checkSinglePeakHint();
  await pickMapPoint(evaluate, .5, .98);
  await click('#peak-map .edit-done');
  assert.equal((await view()).get('utc'), storm.get('utc'));
  await select('leonids-2001');
  assert(await feedback());
  assert.deepEqual(coords(await view()), ['26.5', '128', '0']);
  await select('leonids-1966');
  assert.deepEqual(coords(await view()), coords(storm));
  assert.equal((await view()).get('utc'), storm.get('utc'));

  for (const id of ['perseids&year=2009', 'leonids-2034-nov19', 'leonids-2094', 'draconids-2098']) {
    await openView(width, height, language, id);
    await map();
    await checkHint('#map-site-heading', 'a peak to auto-select site and time', '任一峰值，自动选择地点和时间');
    const result = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('#map-peaks button')];
      const heading = document.getElementById('map-site-heading');
      const instruction = heading.textContent;
      const errors = [];
      for (const size of [16, 20]) {
        document.documentElement.style.fontSize = size + 'px';
        const box = el => el.getBoundingClientRect();
        const footer = box(document.querySelector('#peak-map .edit-done'));
        const world = box(document.getElementById('world-map'));
        const panel = document.querySelector('.map-body');
        if (panel.scrollHeight > panel.clientHeight + 1 || panel.scrollWidth > panel.clientWidth + 1 ||
            world.height < 90 || footer.bottom > innerHeight) errors.push(['panel', size, world.height, panel.scrollHeight, panel.clientHeight]);
        const positions = cards.map(box);
        document.getElementById('world-map').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        if (heading.textContent !== instruction ||
            heading.scrollWidth > heading.clientWidth + 1 || box(heading).height > 1.6 * parseFloat(getComputedStyle(heading).fontSize) ||
            positions.some((b, i) => box(cards[i]).y !== b.y)) errors.push(['pin', size]);
        for (const [i, card] of cards.entries()) {
          const b = positions[i];
          if (card.scrollWidth > card.clientWidth + 1 || card.scrollHeight > card.clientHeight + 1 ||
              b.height < 44 || b.top < 0 || b.bottom > footer.top ||
              !card.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) ||
              (i && (innerWidth > innerHeight ? positions[i-1].bottom > b.top : positions[i-1].right > b.left))) {
            errors.push(['card', size, i, b.toJSON()]);
          }
          card.click();
          if (heading.textContent !== instruction || card.ariaCurrent !== 'true' ||
              Math.abs(+engine.MJD2date(engine.observer.utc) - Number(card.dataset.peak)) >= 1000 ||
              box(document.getElementById('world-map')).y !== world.y) errors.push(['peak', size, i]);
        }
      }
      document.documentElement.style.fontSize = '';
      return { count: cards.length, errors };
    })()`);
    assert.deepEqual(result, { count: 3, errors: [] }, id + ' ' + JSON.stringify(result));
    await click('#peak-map .edit-cancel');
  }
  console.log('Map and timeline peak views, years, links and three-peak layouts passed', width, height, language);
}
