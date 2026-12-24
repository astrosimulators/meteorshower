// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { peakPositioned, bandsReady, mapReady, checkNightCalendar } from './planning-helpers.mjs';

export async function checkAnnualYears({ openView, evaluate, waitFor, send }, language) {
  await openView(300, 550, language, 'perseids&year=2026');
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const choose = year => evaluate(`{
    const field = document.querySelector('#shower-year');
    field.value = '${year}';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  const hash = async () => new URLSearchParams(await evaluate('location.hash.slice(1)'));
  const layout = () => evaluate(`(() => {
    const get = id => document.getElementById(id);
    const panel = get('night-time');
    const scroll = panel.querySelector('.dialog-scroll');
    const jump = get('calendar-upcoming');
    const boxes = [jump, get('calendar-previous'), get('shower-year'), get('calendar-next'),
      panel.querySelector('.edit-done')].map(node => node.getBoundingClientRect());
    const [shortcut, previous, year, next, close] = boxes;
    // The hover fill should frame the text on both sides, even when it wraps.
    const label = document.createRange();
    label.selectNodeContents(jump);
    const text = label.getBoundingClientRect();
    return {
      metrics: [scroll.clientHeight, scroll.scrollHeight, panel.scrollWidth, panel.clientWidth, boxes.map(b => [b.x, b.y, b.width, b.height].map(Math.round))],
      fits: scroll.scrollHeight <= scroll.clientHeight + 1 && panel.scrollWidth <= panel.clientWidth &&
        boxes.every(b => b.width >= 36 && b.height >= 36 && b.left >= 0 && b.right <= innerWidth &&
          b.top >= 0 && b.bottom <= innerHeight) &&
        shortcut.right <= previous.left && shortcut.height <= previous.height + 1 &&
        text.left - shortcut.left >= 4 && shortcut.right - text.right >= 4 &&
        jump.scrollWidth <= jump.clientWidth + 1 && jump.scrollHeight <= jump.clientHeight + 1 &&
        previous.right <= year.left && year.right <= next.left &&
        (next.right <= close.left || next.bottom <= close.top),
      y: next.y, year: get('shower-year').value, peak: new Date(+document.querySelector('#night-targets [data-primary]').dataset.peak).toISOString(),
      position: get('night-radiant-label').title,
      band: get('night-track').style.getPropertyValue('--night-sky-band'),
      curve: get('night-curve-line').getAttribute('d'),
    };
  })()`);
  await click('#open-night-time');
  await waitFor(bandsReady);
  const original = await layout();
  await checkNightCalendar(evaluate, language, 'shower-year');
  const upcomingLabel = () => evaluate(`(() => {
    const button = document.getElementById('calendar-upcoming');
    const visible = button.checkVisibility({ visibilityProperty: true });
    if (button.inert) return visible ? 'unexpected shortcut' : null;
    return visible ? button.textContent : 'missing shortcut';
  })()`);
  const upcoming = language === 'en' ? 'Go to 2027' : '前往 2027';
  assert.equal(await upcomingLabel(), upcoming);
  assert(original.fits && original.year === '2026');
  assert.equal(original.peak, '2026-08-13T03:15:00.000Z');
  await click('#calendar-next');
  await waitFor(bandsReady);
  const next = await layout();
  assert(next.fits && next.year === '2027' && Math.abs(next.y - original.y) < 1);
  assert.equal(await upcomingLabel(), null);
  assert.equal(next.peak, '2027-08-13T09:26:00.000Z');
  const peakText = await evaluate("document.querySelector('#night-targets [data-primary]').title");
  assert(peakText.includes('2027-08-13'), peakText);
  assert.notEqual(original.band, next.band);
  assert.notEqual(original.position, next.position);
  assert.notEqual(original.curve, next.curve);
  assert(await evaluate("document.getElementById('reset-preset').hidden"));
  assert.equal((await hash()).get('year'), '2026', 'A year preview must not change the link');
  await click('#night-time .edit-cancel');
  await click('#open-night-time');
  await waitFor(bandsReady);
  const afterCancel = await layout();
  assert.equal(afterCancel.year, original.year);
  assert.equal(afterCancel.peak, original.peak);
  assert.equal(afterCancel.position, original.position);
  await click('#calendar-next');
  await waitFor(bandsReady);
  // Rapid steps must accumulate even before the previous bands finish.
  // The last step returns to a completed year and must be a cache hit.
  const cursor = await evaluate(`(() => {
    const get = id => document.getElementById(id);
    for (const step of ['next', 'next', 'previous', 'previous', 'previous']) get('calendar-' + step).click();
    const slider = get('night-range');
    slider.value = 50;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    return [get('shower-year').value, get('night-controls').ariaBusy, slider.value];
  })()`);
  assert.deepEqual(cursor, ['2026', 'false', '50']);
  assert.equal((await layout()).peak, original.peak);
  await waitFor(bandsReady);
  assert.equal((await layout()).band, original.band);
  assert.equal(await evaluate("document.getElementById('night-range').value"), '50');
  for (const [width, height] of [[600, 300], [844, 390], [1024, 768], [390, 690], [300, 550]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await waitFor(`innerWidth === ${width} && innerHeight === ${height} &&
      document.getElementById('stage').hasAttribute('data-short-landscape') === ${height <= 448} &&
      !document.querySelector('[data-rotation-occluded]')`);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    const before = await layout();
    await checkNightCalendar(evaluate, language, 'shower-year');
    assert(before.fits, language + ' ' + width + JSON.stringify(before.metrics));
    await choose(1900);
    assert(await evaluate("document.getElementById('calendar-previous').disabled"));
    await choose(2100);
    assert(await evaluate("document.getElementById('calendar-next').disabled"));
    const after = await layout();
    assert(after.fits && after.year === '2100' && after.peak.startsWith('2100-08-'));
    assert.equal(await upcomingLabel(), upcoming);
    await evaluate("document.getElementById('calendar-upcoming').focus()");
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' });
    await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
    assert.equal(await evaluate('document.activeElement.id'), 'shower-year');
    assert.equal(await upcomingLabel(), null);
    assert.equal((await hash()).get('year'), '2026', 'A year preview must not change the link');
    await waitFor(bandsReady);
    const returned = await layout();
    assert.equal(returned.peak, next.peak);
    assert.deepEqual(returned.metrics, after.metrics);
    assert.equal(await evaluate('document.getElementById("shower-year").selectedOptions[0].text'),
      language === 'en' ? '2027 · Forecast' : '2027 · 预测');
    await choose(2026);
  }

  await choose(2027);
  await click('#night-time .edit-done');
  await click('#open-peak-map');
  await waitFor(mapReady);
  assert(await evaluate("document.querySelector('#peak-map [data-shower-name]').textContent.includes('2027') && " +
    "document.getElementById('map-time').textContent.includes('09:26')"));
  await click('#peak-map .edit-cancel');
  await click('#open-showers');
  await click('[data-preset=geminids]');
  assert.equal((await hash()).get('year'), '2027');
  await click('#open-night-time');
  assert.equal((await layout()).peak, '2027-12-14T19:54:00.000Z');
  await click('#night-time .edit-done');
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async text => { window.copied = text; } } })`);
  await click('#open-share');
  await click('[data-share=shower]');
  await waitFor("!document.getElementById('share-menu').open");
  assert.equal(await evaluate('new URL(copied).hash'), '#shower=geminids&year=2027');
  await click('#open-night-time');
  await evaluate(`{
    const slider = document.querySelector('#night-range');
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
  }`);
  await click('#night-time .edit-done');
  await click('#open-share');
  await click('[data-share=view]');
  await waitFor("!document.getElementById('share-menu').open");
  const shared = await evaluate('new URL(copied).hash');
  const originalView = new URLSearchParams(shared.slice(1));
  assert.equal(originalView.get('year'), '2027');
  assert.notEqual(originalView.get('utc'), '2027-12-14T19:54:00.000Z');
  await openView(600, 300, language, shared.slice('#shower='.length));
  const restored = await hash();
  for (const key of ['shower', 'year', 'utc', 'lat', 'lon', 'az', 'alt', 'fov']) {
    assert.equal(restored.get(key), originalView.get(key), key);
  }
  await click('#open-night-time');
  assert.equal((await layout()).year, '2027');
  assert(await evaluate("document.querySelector('#night-range').value === document.querySelector('#night-range').max"));
  await click('#night-time .edit-done');

  // Daylight is directly selectable and displays the actual instant.
  await openView(300, 550, language, 'perseids&year=2026&lat=39&lon=-105&elevation=0' +
    '&az=45&alt=30&fov=120&utc=2026-08-13T18:15:00.000Z&zhr=100&r=2.2');
  await click('#open-night-time');
  const preview = await layout();
  const peakBox = () => evaluate("document.querySelector('#night-targets button').getBoundingClientRect().toJSON()");
  await waitFor(peakPositioned);
  const target = await peakBox();
  await waitFor(bandsReady);
  assert(preview.fits && target.width);
  assert(await evaluate("document.getElementById('night-nearest').hidden && document.querySelector('#night-targets button').checkVisibility()"));
  assert.equal((await hash()).get('utc'), '2026-08-13T18:15:00.000Z');
  await click('#night-targets [data-primary]');
  assert.equal((await layout()).y, preview.y);
  assert.deepEqual(await peakBox(), target);
  await click('#night-time .edit-done');

  // Compare years from the shared polar site, even in daylight. Keep edits and zoom.
  await openView(600, 300, language, 'perseids&year=2026&utc=2026-08-13T03:15:00.000Z' +
    '&az=5&alt=40&fov=93&lat=89&lon=135&elevation=50&zhr=777&r=2.4');
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  await click('#open-night-time');
  await waitFor(bandsReady);
  assert(await evaluate("document.getElementById('night-unavailable').hidden && +document.getElementById('night-range').max >= 1440"));
  await checkNightCalendar(evaluate, language, 'shower-year');
  await click('#calendar-upcoming');
  assert(await evaluate(`!document.querySelector('.shower-selected-year') &&
    !document.getElementById('active-shower-modified').hidden`));
  await click('#night-time .edit-done');
  const edited = await hash();
  assert.deepEqual(['lat', 'lon', 'elevation'].map(key => edited.get(key)), ['89', '135', '50']);
  assert.equal(edited.get('utc'), '2027-08-13T09:26:00.000Z');
  for (const [key, expected] of Object.entries({ year: 2027, fov: 93, zhr: 777, r: 2.4 })) {
    assert.equal(edited.get(key), String(expected), key);
  }
  await click('#open-showers');
  assert(await evaluate("document.querySelector('[data-preset=quadrantids]').textContent.includes('2028')"));
  // Selecting a row after a rollover must still open the year shown.
  await evaluate('Date.now = () => Date.UTC(2028, 0, 15)');
  await click('[data-preset=quadrantids]');
  assert.equal((await hash()).get('year'), '2028');
  assert.equal(await evaluate("document.querySelector('#active-shower .shower-selected-year').textContent"),
    language === 'en' ? '2028' : '2028年');
  await click('#open-night-time');
  assert.equal(await upcomingLabel(), language === 'en' ? 'Go to 2029' : '前往 2029');
  assert(await evaluate("document.getElementById('night-unavailable').hidden"));
  assert.equal((await layout()).peak, '2028-01-04T09:31:00.000Z');
  await click('#night-time .edit-done');
  await click('#open-showers');
  await click('[data-preset=leonids-1966]');
  await click('#open-showers');
  assert(await evaluate("!document.querySelector('.shower-selected-year')"));
  assert(await evaluate("document.querySelector('[data-preset=quadrantids]').textContent.includes('2029')"));
  await click('#shower-menu .dialog-close');
  await click('#open-night-time');
  assert(await evaluate("document.getElementById('night-calendar').hidden"));
  assert(!(await hash()).has('year'));
  await click('#night-time .edit-done');
}
