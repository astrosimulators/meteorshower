// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mapReady, pickMapPoint } from './planning-helpers.mjs';

export async function checkOverlappingPeakMap({ evaluate, waitFor, openView }, width, height, language) {
  await openView(width, height, language, 'leonids-2001');
  const siteState = `['lat', 'lon', 'utc'].map(key => new URLSearchParams(location.hash.slice(1)).get(key))`;
  const originalSite = await evaluate(siteState);
  const liveObserver = '[engine.observer.latitude, engine.observer.longitude, engine.observer.utc]';
  const openingObserver = await evaluate(liveObserver);
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  assert(await evaluate(`(() => {
    const entries = [...document.querySelectorAll('#map-peaks > button')];
    const [first, last] = entries.map(row => row.getBoundingClientRect());
    return entries.length === 2 && ((first.right <= last.left && first.top === last.top) ||
      (first.bottom <= last.top && first.left === last.left)) &&
      entries.every(row => row.textContent.includes('ZHR') && row.scrollWidth <= row.clientWidth + 1) &&
      entries[1].ariaCurrent === 'true' && entries[1].querySelector('strong') !== null;
  })()`), 'The legend must show both strengths and emphasize the primary maximum');
  // The content changes height within a fixed summary slot. Check that the
  // visible lines stay grouped and centered, and that the slot never moves.
  const layout = `(() => {
    const bounds = selector => document.querySelector(selector).getBoundingClientRect();
    const caption = bounds('.map-caption');
    const canvas = bounds('#world-map');
    const name = bounds('#map-location');
    const details = bounds('#map-status');
    if ((canvas.bottom > caption.top + 1 && canvas.right > caption.left) ||
        name.top < caption.top || details.bottom > caption.bottom || name.left < caption.left + 5 ||
        (details.top < name.bottom && details.left < name.right)) throw Error('Misaligned location summary');
    return ['#peak-map', '#world-map', '#peak-map .edit-done', '.map-caption'].map(selector => {
      const { x, y, width, height } = bounds(selector);
      return [x, y, width, height];
    });
  })()`;
  const before = await evaluate(layout);
  assert(await evaluate(`(() => {
    const canvas = document.getElementById('world-map');
    const image = canvas.toDataURL();
    const time = engine.observer.utc;
    const [first, last] = document.querySelectorAll('#map-peaks > button');
    first.click();
    if (engine.observer.utc === time || first.ariaCurrent !== 'true') return false;
    last.click();
    return engine.observer.utc === time && last.ariaCurrent === 'true' && image === canvas.toDataURL();
  })()`), 'Both peak views should reuse the coverage map');
  await evaluate("document.getElementById('peak-map').close(); document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  assert.deepEqual(await evaluate(layout), before);
  if (height > width) {
    assert(await evaluate(`(() => {
      const footer = document.querySelector('#peak-map .edit-actions').getBoundingClientRect();
      const button = document.querySelector('#peak-map .edit-done').getBoundingClientRect();
      return Math.abs(button.top + button.bottom - footer.top - footer.bottom) <= 1.1;
    })()`), 'Done should share the footer center before and after choosing a peak');
  }
  const doneDisabled = "document.querySelector('#peak-map .edit-done').disabled";
  assert(!await evaluate(doneDisabled));
  if (height > width) {
    const initial = await evaluate(`(() => {
      const footer = document.querySelector('#peak-map .edit-actions');
      const status = document.getElementById('map-status');
      return [footer.offsetHeight, status.textContent, status.scrollHeight <= status.offsetHeight + 1];
    })()`);
    assert(initial[0] <= 74 && initial[2], JSON.stringify(initial));
    assert.match(initial[1], language === 'en' ? /visible/ : /可见/);
  }
  await pickMapPoint(evaluate, 0.5, 0.98);
  // The pin straddles the map boundary. Check actual ancestor clipping,
  // since a bounding box alone is unchanged when overflow is hidden.
  assert(await evaluate(`new Promise(resolve => {
    const observer = new IntersectionObserver(([pin]) => {
      observer.disconnect();
      resolve(pin.intersectionRatio > 0.99);
    });
    observer.observe(document.getElementById('map-target-pin'));
  })`), 'A near-polar map pin must remain fully visible');
  assert(!await evaluate(doneDisabled), 'A valid site must remain selectable outside peak coverage');
  assert.deepEqual(await evaluate(layout), before, 'An unavailable location must not move the map or confirmation');
  await pickMapPoint(evaluate, 0.88, 0.43);
  assert(await evaluate(`!${doneDisabled}`));
  assert.deepEqual(await evaluate(layout), before, 'A single visible peak must not move the map or confirmation');
  assert.notDeepEqual(await evaluate(liveObserver), openingObserver, 'A pin must preview a new observer immediately');
  assert.deepEqual(await evaluate(siteState), originalSite, 'The pin must stay out of shared links');
  await evaluate("document.querySelector('#peak-map .edit-cancel').click()");
  assert.deepEqual(await evaluate(liveObserver), openingObserver, 'Cancel restores the sky as well as the link');
  await waitFor("!document.getElementById('peak-map').open");
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  assert.deepEqual(await evaluate(siteState), originalSite, 'Closing without Done must discard the pin');
  assert(!await evaluate(doneDisabled));
  // Overlapping coverage lists both peaks in chronological order without seeking.
  await pickMapPoint(evaluate, .94, .05);
  const fit = await evaluate(`(() => {
    const bounds = id => document.getElementById(id).getBoundingClientRect();
    const popup = bounds('peak-map');
    const map = bounds('world-map');
    const search = bounds('map-search');
    const watch = document.querySelector('#peak-map .edit-done').getBoundingClientRect();
    const key = document.querySelector('.map-key').getBoundingClientRect();
    const choices = [...document.querySelectorAll('#map-peaks button')].map(label => label.getBoundingClientRect());
    return { popup: popup.toJSON(), map: map.toJSON(), fits:
      popup.top >= 0 && popup.bottom <= innerHeight && popup.left >= 0 && popup.right <= innerWidth &&
      (search.bottom <= map.top || search.left >= map.right) &&
      map.height >= 90 && (map.bottom <= key.top + 1 || map.right <= key.left) &&
      key.bottom <= popup.bottom && watch.top >= popup.top && watch.bottom <= popup.bottom &&
      choices.length === 2 && choices.every(option => option.top >= popup.top &&
        option.bottom <= popup.bottom && (option.right <= watch.left || option.bottom <= watch.top + 1)) };
  })()`);
  assert(fit.fits, JSON.stringify(fit));
  assert.deepEqual(await evaluate(layout), before, 'Choosing a peak must not move the map or confirmation');
  assert(await evaluate(`!${doneDisabled}`));
  assert.match(await evaluate("document.getElementById('map-status').textContent"),
    language === 'en' ? /Peaks 1, 2 visible/ : /此处峰值 1、2 可见/);
  assert.equal((await evaluate(liveObserver))[2], openingObserver[2]);
  assert(await evaluate("document.querySelectorAll('#map-peaks [aria-current=true]').length === 0"));
  await evaluate("document.querySelector('#peak-map .edit-done').click()");
  await waitFor("!document.getElementById('peak-map').open");
}

export async function confirmCurrentSite(evaluate, waitFor) {
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  await evaluate("document.querySelector('#peak-map .edit-done').click()");
  assert(await evaluate("!document.getElementById('peak-map').open"));
}

export async function checkPlaceSearch({ send, evaluate, waitFor, openView }) {
  await openView(390, 690, 'en', 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  await evaluate("document.querySelector('#open-peak-map').click()");
  await waitFor(mapReady);
  const title = await evaluate("document.getElementById('peak-map-title').getBoundingClientRect().toJSON()");
  const pointer = { button: 'left', clickCount: 1, x: title.left + title.width / 2 };
  await send('Input.dispatchMouseEvent', { ...pointer, type: 'mousePressed', y: title.top + title.height / 2 });
  await send('Input.dispatchMouseEvent', { ...pointer, type: 'mouseMoved', y: 1, buttons: 1 });
  await send('Input.dispatchMouseEvent', { ...pointer, type: 'mouseReleased', y: 1 });
  assert(await evaluate("document.getElementById('peak-map').open"), 'Dragging out must not dismiss a dialog');
  const before = await evaluate('location.hash');
  const search = async query => {
    await evaluate(`(() => {
      const input = document.getElementById('map-search');
      input.focus();
      input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor("document.querySelector('#map-search-results [role=option]')?.checkVisibility()");
  };
  await search('Tokyo');
  await evaluate(`document.getElementById('world-map').focus();
    document.getElementById('world-map').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
  assert.equal(await evaluate("document.getElementById('map-search').value"), '', 'A new map pin supersedes an unfinished search');
  assert.equal(await evaluate('location.hash'), before);
  await search('a');
  await evaluate("document.getElementById('map-search-popup').scrollTop = 100");
  assert(await evaluate("document.getElementById('map-search-popup').scrollTop > 0"));
  await search('s');
  assert.equal(await evaluate("document.getElementById('map-search-popup').scrollTop"), 0);
  await evaluate("document.getElementById('map-search').dispatchEvent(new CompositionEvent('compositionstart'))");
  assert(await evaluate("document.getElementById('map-search-popup').hidden"), 'IME composition must hide stale results');
  await evaluate("document.getElementById('peak-map').close(); document.getElementById('open-peak-map').click()");
  assert.equal(await evaluate("document.getElementById('map-search').value"), '');
  await search('Tokyo');
  await evaluate("document.querySelector('#map-search-results [role=option]').click()");
  assert.equal(await evaluate('location.hash'), before, 'A search result previews a site without publishing it');
  assert(await evaluate("!document.querySelector('#map-target-pin').hidden"));
  assert(await evaluate("!document.querySelector('#peak-map .edit-done').disabled"));
  await evaluate("document.querySelector('#peak-map .edit-done').click()");
  assert.notEqual(await evaluate('location.hash'), before);
  const place = "new URLSearchParams(location.hash.slice(1)).get('place')";
  const city = await evaluate(place);
  assert(city);
  await confirmCurrentSite(evaluate, waitFor);
  assert.equal(await evaluate(place), city, 'Reconfirming the current site must retain the selected city');
}

export async function checkSinglePeakMap(evaluate, waitFor, language) {
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const open = async () => {
    await click('#open-peak-map');
    await waitFor(mapReady);
  };
  const caption = () => evaluate("document.getElementById('map-status').textContent");
  const visible = language === 'en' ? 'Peak visible here' : '此处峰值可见';
  const layout = () => evaluate(`['#world-map', '#map-peaks', '#peak-map .edit-done'].map(selector => {
    const item = document.querySelector(selector);
    const { x, y, width, height } = item.getBoundingClientRect();
    if (item.scrollWidth > item.clientWidth + 1 || y + height > innerHeight + 1) throw Error(selector);
    return [x, y, width, height];
  })`);
  const atKittPeak = async () => {
    assert.equal(await caption(), visible);
    assert(await evaluate(`!document.querySelector('#peak-map .edit-done').disabled &&
      document.querySelector('#map-peaks button').ariaCurrent === 'true' &&
      document.getElementById('map-time').textContent === '11:54 UTC' &&
      document.getElementById('map-peaks').textContent.includes('ZHR ≈90,000')`));
  };
  await open();
  await atKittPeak();
  const initial = await layout();
  await click('#map-peaks > button');
  assert(await evaluate("document.getElementById('map-target-pin').hidden"));
  await pickMapPoint(evaluate, (180 - 134.42) / 360, (90 - 38.47) / 180);
  assert.equal(await caption(), visible);
  assert.deepEqual(await layout(), initial);
  await click('#peak-map .edit-cancel');
  await click('#open-night-time');
  await evaluate(`{
    const range = document.getElementById('night-range');
    range.value = 0;
    for (const type of ['input', 'change']) range.dispatchEvent(new Event(type, { bubbles: true }));
  }`);
  await click('#night-time .edit-done');
  const before = await evaluate('location.hash');
  await open();
  assert.equal(await caption(), visible);
  assert.equal(await evaluate("document.getElementById('map-time').textContent"), '11-16\n19:26 UTC',
    'The location picker must distinguish the previous night from the single peak date');
  assert(await evaluate("document.querySelector('#map-peaks button').ariaCurrent === 'false'"));
  assert.deepEqual(await layout(), initial);
  assert(await evaluate(`(() => {
    const root = document.documentElement.style;
    const original = root.fontSize;
    root.fontSize = '20px';
    try {
      const area = document.querySelector('.map-caption').getBoundingClientRect();
      const status = document.getElementById('map-status');
      const label = status.getBoundingClientRect();
      const row = document.querySelector('#map-peaks > button');
      return label.bottom <= area.bottom + 1 && status.scrollWidth <= status.clientWidth + 1 &&
        row.scrollWidth <= row.clientWidth + 1;
    } finally {
      root.fontSize = original;
    }
  })()`), 'The site summary and legend must remain readable at 125%');
  await click('#map-peaks > button');
  await atKittPeak();
  assert.equal(await evaluate('location.hash'), before);
  await click('#peak-map .edit-cancel');
  assert.equal(await evaluate('location.hash'), before);
  await click('#open-night-time');
  await click('#night-targets [data-primary]');
  await click('#night-time .edit-done');
  await waitFor("location.hash.includes('1966-11-17T11%3A54')");
}
