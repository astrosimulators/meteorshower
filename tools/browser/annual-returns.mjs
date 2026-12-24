// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { checkNightCalendar, mapReady, pickMapPoint } from './planning-helpers.mjs';

// Use a real location on each side of the forecast, then restore a late
// maximum on a different date. Pin the exact instant using the existing map.
export async function checkAnnualReturns({ openView, waitFor, evaluate }, language) {
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const hash = async () => new URLSearchParams(await evaluate('location.hash.slice(1)'));
  const calendar = () => evaluate(`['quadrantids', 'perseids', 'geminids'].map(id =>
    document.querySelector('[data-preset=' + id + '] .shower-option-name').textContent.slice(0, 4))`);
  // A different return and a parameter override are independent states.
  const checkSelection = async (year, modified = false) => {
    const label = year === 2027 ? null : String(year) + (language === 'en' ? '' : '年');
    const observed = await evaluate(`(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--edited)';
      document.body.append(probe);
      const amber = getComputedStyle(probe).color;
      probe.remove();
      const read = button => {
        const mark = button.querySelector('.shower-selected-year');
        return {
          label: mark?.textContent ?? null,
          yearOnly: !mark || (getComputedStyle(mark).color === amber &&
            getComputedStyle(mark.parentElement).color !== amber),
          modified: !button.querySelector('.shower-modified').hidden,
        };
      };
      return {
        dock: read(document.getElementById('open-showers')),
        captions: ['#peak-map .dialog-meta', '#night-site', '#editor-shower-name'].map(selector => {
          const name = document.querySelector(selector).firstElementChild;
          const mark = name.querySelector('.shower-selected-year');
          return [mark?.textContent ?? null, getComputedStyle(name).color === amber,
            Boolean(mark && getComputedStyle(mark).color === amber)];
        }),
        row: read(document.querySelector('.shower-option[aria-current]')),
        other: document.querySelectorAll('.shower-option:not([aria-current]) .shower-selected-year').length,
        reset: !document.getElementById('reset-preset').hidden,
      };
    })()`);
    const expected = { label, yearOnly: true, modified };
    const captions = Array(3).fill([label, false, Boolean(label)]);
    assert.deepEqual(observed, { dock: expected, row: expected, captions, other: 0, reset: modified });
  };
  const ready = "document.getElementById('night-controls').ariaBusy === 'false'";
  const selectYear = year => evaluate(`{
    const years = document.getElementById('shower-year');
    years.value = '${year}';
    years.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  const checkLabels = async (year, marker, chart = marker) => {
    const option = await evaluate("document.getElementById('shower-year').selectedOptions[0].textContent");
    assert.equal(option, marker ? year + ' · ' + marker : String(year));
    if (chart) assert.equal(await evaluate("document.getElementById('night-curve-source').title"), chart);
  };
  const strong = language === 'en' ? 'Strong peak' : '强峰';
  const double = language === 'en' ? 'Double peak' : '双峰';
  const outburst = language === 'en' ? 'Outburst' : '爆发';
  const locationAt = async (lat, lon) => {
    const utc = (await hash()).get('utc');
    await pickMapPoint(evaluate, (180 + lon) / 360, (90 - lat) / 180);
    assert.equal(await evaluate("document.getElementById('map-time').dateTime"), utc);
    return evaluate("document.getElementById('map-status').textContent");
  };
  await openView(300, 550, language, 'perseids&year=2027');
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  await click('#open-night-time');
  await click('#calendar-next');
  await waitFor(ready);
  assert.equal(await evaluate("document.getElementById('night-curve-source').title"),
    language === 'en' ? 'Possible outburst' : '可能爆发');
  assert(await evaluate("document.getElementById('active-shower-modified').hidden"));
  await click('#night-time .edit-done');
  assert.equal((await hash()).get('zhr'), '275');
  await click('#open-showers');
  assert.deepEqual(await calendar(), ['2028', '2028', '2027']);
  await checkSelection(2028);
  assert(await evaluate(`[...document.querySelectorAll('[data-preset=perseids]')].length === 1 &&
    document.querySelector('[data-preset=perseids]').textContent.includes('275') &&
    document.querySelector('[data-preset=perseids]').textContent.includes('${language === 'en' ? 'Forecast' : '预测'}')`));
  await click('#shower-menu .dialog-close');
  await click('#open-shower-editor');
  await evaluate(`{
    const rate = document.getElementById('zhr');
    rate.value = '4567';
    rate.dispatchEvent(new Event('input', { bubbles: true }));
    rate.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  await click('#shower-editor .edit-done');
  await checkSelection(2028, true);
  await click('#reset-preset');
  await checkSelection(2028);
  assert.equal((await hash()).get('zhr'), '275');
  // Year changes during a slow first transfer must keep the map stable
  // and allocate a coverage image only for the final selection.
  await evaluate(`{
    const fetchResource = window.fetch;
    const canvas = document.getElementById('world-map');
    const prototype = CanvasRenderingContext2D.prototype;
    const paint = prototype.putImageData;
    let masks = 0;
    prototype.putImageData = function(image, ...args) {
      if (image.width === canvas.width && image.height === canvas.height) masks++;
      return paint.call(this, image, ...args);
    };
    window.endCoverageCheck = () => {
      prototype.putImageData = paint;
      return masks;
    };
    window.fetch = (url, options) => {
      const request = fetchResource(url, options);
      if (!new URL(url, location.href).pathname.endsWith('/world-land.json')) return request;
      window.fetch = fetchResource;
      return new Promise(resolve => window.finishCoast = () => resolve(request));
    };
  }`);
  await click('#open-peak-map');
  const mapBox = () => evaluate("document.getElementById('world-map').getBoundingClientRect().toJSON()");
  const loading = await mapBox();
  await selectYear(2009);
  assert.equal(await evaluate("document.getElementById('map-peaks').childElementCount"), 3);
  await click('#calendar-next');
  await selectYear(2028);
  assert.deepEqual(await mapBox(), loading);
  await evaluate('finishCoast()');
  await waitFor(mapReady);
  assert.equal(await evaluate('endCoverageCheck()'), 1, 'Only the current year needs a coverage image');
  assert.deepEqual(await mapBox(), loading);
  const labels = await evaluate("[...document.querySelectorAll('#map-peaks > button')].map(el => el.textContent)");
  assert.equal(labels.length, 2);
  assert(!labels[0].includes('05:30') && labels[0].includes('275'));
  assert(!labels[1].includes('15:44') && labels[1].includes('120'));
  assert.equal(await evaluate("document.querySelectorAll('#map-peaks > button:first-child strong').length"), 1);
  assert.equal(await locationAt(36, -90), language === 'en' ? 'Only peak 1 visible' : '此处仅峰值 1 可见');
  assert.equal(await locationAt(36, 135), language === 'en' ? 'Only peak 2 visible' : '此处仅峰值 2 可见');
  await click('#peak-map .edit-done');
  assert(!(await hash()).has('peak'));
  await click('#open-night-time');
  assert(await evaluate("document.querySelector('#night-targets [data-primary]').ariaPressed === 'true'"));
  await click('#night-targets button:last-child');
  assert.equal(await evaluate("new Date(+document.querySelector('#night-targets [aria-pressed=true]').dataset.peak).toISOString()"), '2028-08-12T15:44:00.000Z');
  for (const year of [2018, 2024]) {
    await selectYear(year);
    await waitFor(ready);
    await checkLabels(year, double);
  }
  await selectYear(2021);
  await waitFor(ready);
  await checkLabels(2021, outburst, outburst + ' · ' + double);
  await click('#night-curve-source');
  await waitFor("document.querySelector('#info-content #perseids-activity')?.textContent.includes('36')");
  const explanation = await evaluate("document.querySelector('#info-content #perseids-activity').textContent");
  assert(explanation.includes(double) && explanation.toLowerCase().includes(outburst.toLowerCase()));
  await click('#info-menu .dialog-close');
  await click('#night-time .edit-done');
  assert.equal((await hash()).get('zhr'), '172');
  await click('#open-peak-map');
  await waitFor(mapReady);
  await locationAt(36, -110);
  await click('#peak-map .edit-done');
  await click('#open-night-time');
  await click('#night-targets [data-primary]');
  await click('#night-time .edit-done');
  const saved = await hash();
  assert(!saved.has('peak'));
  assert.equal(saved.get('utc'), '2021-08-14T08:12:00.000Z');
  await openView(600, 300, language, saved.toString().slice('shower='.length));
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  await click('#open-showers');
  assert.deepEqual(await calendar(), ['2028', '2021', '2027']);
  await checkSelection(2021);
  await click('[data-preset=perseids]');
  assert(!(await hash()).has('peak'));
  assert(await evaluate("document.querySelectorAll('dialog[open]').length === 1 && document.querySelector('#night-time').open"));
  await waitFor(ready);
  assert.equal(await evaluate("new Date(+document.querySelector('#night-targets [aria-pressed=true]').dataset.peak).toISOString()"), saved.get('utc'));
  await checkLabels(2021, outburst, outburst + ' · ' + double);
  await selectYear(2016);
  await waitFor(ready);
  await checkLabels(2016, outburst);
  await selectYear(2029);
  await waitFor(ready);
  assert(await evaluate("document.getElementById('active-shower-forecast').hidden"));
  await click('#night-time .edit-done');
  assert.equal((await hash()).get('zhr'), '100');
  assert(!(await hash()).has('peak'));
  await click('#open-shower-editor');
  assert.equal(await evaluate("document.getElementById('zhr').value"), '100');
  await click('#shower-editor .edit-done');
  await click('#open-showers');
  assert.deepEqual(await calendar(), ['2028', '2029', '2027']);
  await click('[data-preset=geminids]');
  assert.equal((await hash()).get('year'), '2027');
  await click('#open-showers');
  assert.deepEqual(await calendar(), ['2028', '2027', '2027']);
  await checkSelection(2027);
  await click('#shower-menu .dialog-close');

  // A projected annual peak is the selected year's default, with its own
  // evidence label and no forecast badge or parameter override.
  await click('#open-night-time');
  await selectYear(2100);
  await waitFor(ready);
  assert.equal(await evaluate("document.getElementById('night-curve-source').title"),
    language === 'en' ? 'Projected trend' : '长期趋势推算');
  assert.equal(await evaluate("document.getElementById('shower-year').selectedOptions[0].textContent"), '2100');
  await click('#night-curve-source');
  await waitFor("document.querySelector('#info-content #geminids-activity')?.textContent.includes('173')");
  await click('#info-menu .dialog-close');
  await click('#night-time .edit-done');
  assert.equal((await hash()).get('zhr'), '173');
  await click('#open-showers');
  await checkSelection(2100);
  assert(await evaluate("document.querySelector('[data-preset=geminids]').textContent.includes('173')"));
  assert(await evaluate("document.getElementById('active-shower-forecast').hidden"));
  await click('#shower-menu .dialog-close');

  // An open tab can cross the next return without any change to the selected year.
  await openView(300, 550, language, 'perseids&year=2027');
  await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
  await click('#open-shower-editor');
  await evaluate(`{
    const field = document.getElementById('zhr');
    field.value = 100;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await click('#shower-editor .edit-done');
  await click('#open-night-time');
  await evaluate(`Date.now = () => Date.UTC(2027, 8, 1);
    document.dispatchEvent(new Event('visibilitychange'))`);
  assert.equal(await evaluate("document.getElementById('calendar-upcoming').value"), '2028');
  assert(await evaluate("document.querySelector('#night-site .shower-selected-year')?.textContent.includes('2027')"));
  await selectYear(2029);
  await click('#night-time .edit-done');
  // The override matches this year's preset but will still affect other years.
  await click('#open-shower-editor');
  assert.equal(await evaluate("document.querySelector('#zhr-preset:not([inert])')?.textContent"),
    language === 'en' ? 'Kept edit' : '跨年保留');
  assert(!await evaluate("document.getElementById('zhr').classList.contains('shower-metric-edited')"));
  await click('#editor-reset');
  assert(await evaluate("document.getElementById('zhr-preset').inert"));
  await click('#shower-editor .edit-cancel');
  assert.equal((await hash()).get('held'), 'zhr');

  // Either peak can come first within one Quadrantid viewing window.
  await openView(300, 550, language, 'quadrantids&year=2009');
  await click('#open-night-time');
  await waitFor(ready);
  await checkNightCalendar(evaluate, language, 'shower-year');
  assert.equal((await hash()).get('zhr'), '145');
  for (const [year, zhr, marker] of [
    [2014, 150, strong], [2016, 110, double], [2020, 71, double],
    [2022, 44], [2025, 65, double], [2027, 80],
  ]) {
    await selectYear(year);
    await waitFor(ready);
    await checkLabels(year, marker);
    assert.equal(await evaluate("document.getElementById('zhr').value"), String(zhr));
    assert.equal(await evaluate("document.getElementById('night-targets').childElementCount > 1"), marker === double);
    assert.equal((await hash()).get('year'), '2009');
    assert(await evaluate("document.getElementById('active-shower-forecast').hidden"));
  }
  await click('#night-curve-source');
  await waitFor("document.querySelector('#info-content #quadrantids-activity')?.textContent.includes('80')");
  const note = await evaluate("document.querySelector('#info-content #quadrantids-activity').textContent");
  for (const label of [strong, double]) {
    assert(note.includes(label));
  }
  await click('#info-menu .dialog-close');
  await click('#night-time .edit-done');
}
