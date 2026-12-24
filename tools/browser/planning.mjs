// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { peakPositioned, bandsReady, mapReady, pickMapPoint } from './planning-helpers.mjs';
import { confirmCurrentSite, checkSinglePeakMap } from './peak-map.mjs';

export async function checkJumpToPeak({ evaluate, waitFor, openView }, width, height, language) {
  await openView(width, height, language, 'leonids-1966');
  await evaluate("document.getElementById('open-night-time').click()");
  await waitFor(peakPositioned);
  const layout = await evaluate(`(() => {
    const bounds = id => document.getElementById(id).getBoundingClientRect();
    const button = document.querySelector('#night-targets button').getBoundingClientRect();
    const slider = bounds('night-range');
    const source = bounds('night-curve-source');
    const zoom = bounds('night-zoom');
    const footer = document.querySelector('#night-time .edit-actions').getBoundingClientRect();
    return [
      button.width >= 44 && button.height >= 24 && button.bottom <= slider.top,
      source.bottom <= slider.top || source.right <= slider.left,
      zoom.bottom <= footer.top && slider.bottom <= footer.top,
    ];
  })()`);
  assert.deepEqual(layout, [true, true, true]);
  const positions = () => evaluate(`['#night-targets button', '#night-range', '#night-time .edit-done'].map(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [x, y, width, height];
  })`);
  const initial = await positions();
  const position = () => evaluate("document.getElementById('night-radiant-label').title");
  const atMaximum = await position();
  const atPeak = "document.querySelector('#night-targets button').getAttribute('aria-pressed') === 'true'";
  assert(await evaluate(atPeak));
  assert.equal(await evaluate("new Date(+document.querySelector('#night-targets [data-primary]').dataset.peak).toISOString()"), '1966-11-17T11:54:00.000Z');
  await evaluate(`const slider = document.getElementById('night-range');
    slider.value = 0;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));`);
  assert(await evaluate("location.hash.includes('1966-11-17T11%3A54') && engine.MJD2date(engine.observer.utc).getTime() !== Date.parse('1966-11-17T11:54Z')"));
  assert.equal(await evaluate(atPeak), false);
  assert.notEqual(await position(), atMaximum);
  assert.deepEqual(await positions(), initial);
  await evaluate("document.querySelector('#night-targets button').click()");
  assert.equal(await position(), atMaximum);
  await waitFor("location.hash.includes('1966-11-17T11%3A54')");
  assert(await evaluate(atPeak));
  assert(await evaluate("document.getElementById('night-time').open && +document.getElementById('night-range').value > 0"));
  assert.deepEqual(await positions(), initial);
  await evaluate("document.querySelector('#night-time .edit-done').click()");
  assert(await evaluate("!document.getElementById('night-time').open"));

  // Accepting the current pin should keep the Kitt Peak observer at altitude.
  const elevation = await evaluate('engine.core.observer.elevation');
  assert(elevation > 0);
  await confirmCurrentSite(evaluate, waitFor);
  assert.equal(await evaluate('engine.core.observer.elevation'), elevation);
  await checkSinglePeakMap(evaluate, waitFor, language);
}

// A time change must not select a different return peak. Check both a
// one-peak site and a polar site with two choices on the same local night.
export async function checkPeakNavigation(session, language) {
  const { send, evaluate, waitFor, openView, openWithLanguage, appReady } = session;
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const jump = "new Date(+document.querySelector('#night-targets [data-primary]').dataset.peak).toISOString().slice(11, 16) + ' UTC'";
  const timeline = () => evaluate(`(() => {
    const field = name => document.getElementById('night-' + name);
    const slider = field('range');
    return {
      from: field('start').textContent, to: field('end').textContent,
      utc: field('utc').textContent, position: slider.value, ticks: slider.max,
      cursor: field('curve-cursor').getAttribute('x1'),
      curve: field('curve-line').getAttribute('d'), bands: field('track').style.cssText,
    };
  })()`);
  const seek = fraction => evaluate(`(() => {
    const slider = document.getElementById('night-range');
    slider.value = Math.round(slider.max * ${fraction});
    for (const type of ['input', 'change']) slider.dispatchEvent(new Event(type, { bubbles: true }));
  })()`);
  await openView(300, 550, language, 'leonids-2001');
  await click('#open-night-time');
  await seek(0.1);
  await click('#night-time .edit-done');
  await click('#open-night-time');
  assert.equal(await evaluate(jump), '18:16 UTC');
  await waitFor("document.getElementById('night-rate').textContent === " +
    JSON.stringify(language === 'en' ? 'Radiant down' : '辐射点已落'));
  await click('#night-targets [data-primary]');
  await waitFor("document.getElementById('night-rate').textContent.includes('≈')");
  await click('#night-time .edit-done');
  await click('#open-peak-map');
  await waitFor(mapReady);
  await pickMapPoint(evaluate, .94, .05);
  await click('#peak-map .edit-done');
  await click('#open-night-time');
  assert.equal(await evaluate(jump), '18:16 UTC');
  await waitFor(bandsReady);
  await click('#night-targets button:first-child');
  const peakView = await timeline();
  assert.equal(peakView.utc, '10:39');
  assert(+peakView.position > 0 && +peakView.position < +peakView.ticks && +peakView.ticks >= 1440);
  for (const position of [0, 0.05, 0.95, 1]) {
    await seek(position);
    const picked = await timeline();
    await click('#night-time .edit-done');
    await click('#open-night-time');
    const reopened = await timeline();
    assert.equal(reopened.position, picked.position, 'Reopening a polar night moved the slider');
    assert.deepEqual(reopened, picked);
    assert.equal(reopened.from, peakView.from);
    assert.equal(reopened.to, peakView.to);
  }
  const shared = await timeline();
  await click('#night-time .edit-done');
  const url = new URL(await evaluate('location.href'));
  assert(!new URLSearchParams(url.hash.slice(1)).has('peak'));
  await send('Emulation.setDeviceMetricsOverride', { width: 600, height: 300, deviceScaleFactor: 2, mobile: true });
  await openWithLanguage(url, language);
  await waitFor(appReady);
  await click('#open-night-time');
  assert.equal(await evaluate(jump), '18:16 UTC');
  await waitFor(bandsReady);
  assert.deepEqual(await timeline(), shared, 'A shared link shifted the polar timeline');
  await click('#night-targets button:first-child');
  assert.deepEqual(await timeline(), peakView);
  await click('#night-time .edit-done');
  assert(await evaluate("location.hash.includes('10%3A39')"));

  await openView(300, 550, language, 'perseids&year=2026');
  await click('#open-peak-map');
  const originalUTC = await evaluate('engine.observer.utc');
  const search = async query => {
    await evaluate(`(() => {
      const field = document.getElementById('map-search');
      field.focus();
      field.value = ${JSON.stringify(query)};
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor("document.querySelector('#map-search-results [role=option]')?.checkVisibility()");
  };
  await search(language === 'en' ? 'Okinawa' : '冲绳');
  assert.equal(await evaluate("document.querySelector('#map-search-results small').textContent"),
    language === 'en' ? 'Observing site' : '预设观测点');
  await search(language === 'en' ? 'Shanghai' : '上海');
  await click('#map-search-results [role=option]');
  const status = () => evaluate("document.getElementById('map-status').textContent");
  const hidden = language === 'en' ? 'No peak visible here' : '此处峰值不可见';
  assert.equal(await status(), hidden);
  assert.equal(await evaluate('engine.observer.utc'), originalUTC);
  await click('#peak-map .edit-done');
  await click('#open-peak-map');
  await waitFor(mapReady);
  assert.equal(await status(), hidden);
  assert.equal(await evaluate('engine.observer.utc'), originalUTC);
  assert(await evaluate("document.querySelector('#map-peaks button').ariaCurrent === 'false'"));
  await click('#peak-map .edit-cancel');
  await click('#open-night-time');
  assert(await evaluate("!document.querySelector('#night-targets button').hidden"));
  assert((await evaluate("document.querySelector('#night-targets button').title")).includes(
    language === 'en' ? 'Daylight at peak' : '峰值时是白天'));
  await click('#night-targets [data-primary]');
  await waitFor(bandsReady);
  assert.equal(await evaluate("document.getElementById('night-sky-label').textContent"),
    language === 'en' ? 'Daylight' : '白天');
  await click('#night-time .edit-done');
}
