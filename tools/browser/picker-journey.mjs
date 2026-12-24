// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mapReady, peakPositioned, pickMapPoint } from './planning-helpers.mjs';

// Exercise only public controls so the same checks run against packaged builds.
export async function checkPickerJourney({ evaluate, waitFor, openView, send }, width, height, language) {
  const open = preset => openView(width, height, language, preset, { diagnostics: false });
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const chart = () => evaluate(`(() => {
    const field = id => document.getElementById('night-' + id);
    return {
      utc: field('utc').textContent, start: field('start').textContent, end: field('end').textContent,
      ticks: field('range').max, position: field('range').value,
      peaks: [...field('targets').children].filter(b => !b.hidden).map(b => b.dataset.peak),
    };
  })()`);
  async function openChart() {
    await click('#open-night-time');
    await waitFor(peakPositioned);
    return chart();
  }

  // The first minute in Okinawa used to leave just one peak after moving west.
  await open('leonids-2001');
  await openChart();
  await evaluate(`{
    const slider = document.getElementById('night-range');
    slider.value = 0;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await click('#night-time .edit-done');
  await click('#open-peak-map');
  await waitFor(mapReady);
  await pickMapPoint(evaluate, .5, .27);
  await click('#peak-map .edit-done');
  const moved = await openChart();
  assert.equal(moved.utc, '03:28');
  assert.equal(moved.peaks.length, 2);
  await click('#night-targets button');
  await click('#night-zoom');
  assert(Number((await chart()).ticks) < Number(moved.ticks));
  await click('#night-zoom');
  assert.deepEqual((await chart()).peaks, moved.peaks);
  await click('#night-time .edit-done');
  await waitFor("location.hash.includes('2001-11-18T10%3A39')");
  const saved = await evaluate("location.hash.slice('#shower='.length)");
  const reopened = await openChart();
  assert.deepEqual(reopened.peaks, moved.peaks);
  await open(saved);
  assert.deepEqual(await openChart(), reopened);

  // Measure the actual captions inside the padded header at 125% text size.
  await open('leonids-2034-nov19');
  const insets = width > height ? { left: 44, right: 44, bottom: 21 } : { top: 47, bottom: 34 };
  await send('Emulation.setSafeAreaInsetsOverride', { insets });
  await evaluate("document.documentElement.style.fontSize = '20px'");
  await click('#open-shower-editor');
  await evaluate(`{
    const input = document.getElementById('zhr');
    input.value = 123;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  assert(await evaluate(`(() => {
    const sheet = document.getElementById('shower-editor');
    const header = sheet.querySelector('header');
    const box = header.getBoundingClientRect();
    const style = getComputedStyle(header);
    return ['#editor-shower-name > span', '#editor-shower-speed', '#editor-shower-modified'].every(selector => {
      const label = header.querySelector(selector);
      const rect = label.getBoundingClientRect();
      return !label.inert && rect.width > 0 && label.scrollWidth <= label.clientWidth + 1 &&
        rect.left >= box.left + parseFloat(style.paddingLeft) - 1 &&
        rect.right <= box.right - parseFloat(style.paddingRight) + 1;
    });
  })()`), 'Edited forecast caption overflows the header');
  await click('#shower-editor .edit-cancel');
  await evaluate("document.documentElement.style.fontSize = ''");
  await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
}

// A running shared view should keep both the viewer and the open sheet current.
// Step the observer by a minute to avoid a wall-clock wait at the boundary.
export async function checkLiveCaptions({ evaluate, send, openView, waitFor }) {
  const link = 'perseids&year=2009&utc=2009-08-12T08%3A06%3A00.000Z&az=344&alt=60&fov=120' +
    '&lat=22.3069&lon=114.1831&elevation=0&place=1159151629&zhr=180&r=2.2&sky-clock=running';
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const hold = await send('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).includes('skydata/places.json')) await new Promise(resolve => window.allowCity = resolve);
      return fetch.call(window, url, options);
    };
  }` });
  try {
    for (const [panel, lang, city] of [['peak-map', 'en', 'Hong Kong'], ['night-time', 'zh-CN', '香港']]) {
      await openView(320, 480, lang, link);
      await click('#open-' + panel);
      await waitFor("typeof window.allowCity === 'function'");
      const captions = `['sky-status', 'map-location', 'night-location'].map(id => document.getElementById(id).textContent)`;
      assert(!(await evaluate(captions)).includes(city));
      await evaluate('window.allowCity()');
      await waitFor(`document.getElementById('sky-status').textContent === '${city}'`);
      assert.deepEqual(await evaluate(captions), [city, city, city]);
      const start = await evaluate("document.getElementById('sky-clock').dateTime");
      await evaluate('engine.observer.utc += 1 / 1440');
      await waitFor(`document.getElementById('sky-clock').dateTime !== '${start}'`);
      const current = await evaluate("document.getElementById('sky-clock').dateTime.slice(11, 16)");
      if (panel === 'peak-map') {
        assert.equal(await evaluate("document.getElementById('map-time').dateTime.slice(11, 16)"), current);
        await waitFor(mapReady);
        await pickMapPoint(evaluate, .4, .4);
        await click('#peak-map .edit-done');
        assert(!(await evaluate(captions)).includes(city));
      } else {
        assert.equal(await evaluate("document.getElementById('night-utc').textContent"), current);
        await click('#night-targets button:last-child');
        await click('#night-time .edit-cancel');
        assert.deepEqual(await evaluate(captions), [city, city, city]);
      }
      assert.equal(await evaluate('engine.core.time_speed'), 1);
    }
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', hold);
  }
}
