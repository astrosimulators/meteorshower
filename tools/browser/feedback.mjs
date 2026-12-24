// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

// Hold each operation open independently of CPU speed and network caches.
export async function checkActionFeedback({ openView, evaluate, waitFor }, width, height, language) {
  const chinese = language === 'zh-CN';
  await openView(width, height, language, 'perseids&year=2026');
  await waitFor("document.getElementById('startup-screen').hidden");
  await evaluate(`{
    window.getFeedback = id => document.getElementById(id);
    window.writes = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: text => new Promise((resolve, reject) => writes.push({ text, resolve, reject })),
    } });
    window.buttonLayout = () => [...document.querySelectorAll('dialog[open] button')].map(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return [x, y, width, height];
    });
  }`);

  for (const [opener, panel, choice] of [
    ['open-share', 'share-menu', '[data-share=view]'],
    ['open-share', 'share-menu', '[data-share=shower]'],
    ['open-meteor-diagnostics', 'meteor-diagnostics', '#copy-meteor-diagnostics'],
  ]) {
    const initial = await evaluate(`(() => {
      getFeedback('${opener}').click();
      window.copyChoice = document.querySelector('${choice}');
      const layout = buttonLayout();
      const label = copyChoice.innerText;
      copyChoice.click();
      copyChoice.click();
      document.querySelector('#share-menu[open] [data-share=shower]')?.click();
      return { layout, quiet: label === copyChoice.innerText, busy: copyChoice.ariaBusy, count: writes.length };
    })()`);
    assert(initial.quiet && initial.busy === 'true' && initial.count === 1);
    await waitFor(`copyChoice.innerText.includes('${chinese ? '正在复制…' : 'Copying…'}')`);
    assert.deepEqual(await evaluate('buttonLayout()'), initial.layout);
    if (panel === 'share-menu') {
      // A permission result from an earlier opening cannot settle the next copy.
      await evaluate(`getFeedback('share-menu').close();
        getFeedback('open-share').click();
        copyChoice.click();
        writes.shift().resolve();`);
      assert(await evaluate("getFeedback('share-menu').open && copyChoice.ariaBusy === 'true' && writes.length === 1"));
      await evaluate('writes.shift().resolve()');
      await waitFor("!getFeedback('share-menu').open");
    } else {
      await evaluate("document.execCommand = () => false; writes.shift().reject(Error('denied'))");
      assert(await evaluate(`getFeedback('meteor-diagnostics-status').textContent.includes('${chinese ? '手动' : 'manually'}')
        && !copyChoice.ariaBusy && !copyChoice.ariaDisabled`));
      await evaluate('copyChoice.click(); writes.shift().resolve()');
      assert.equal(await evaluate("getFeedback('meteor-diagnostics-status').textContent"), chinese ? '报告已复制' : 'Report copied');
      await evaluate("getFeedback('meteor-diagnostics').close()");
    }
  }

  await evaluate("getFeedback('open-night-time').click()");
  await waitFor("getFeedback('night-controls').ariaBusy === 'false'");
  // The very first render must be usable before any background frame.
  // Scrub and zoom in the same task, then compare the finished readout.
  await evaluate(`{
    window.readClock = () => {
      const get = getFeedback;
      const slider = get('night-range');
      return {
        max: slider.max, value: slider.value, spoken: slider.getAttribute('aria-valuetext'),
        sky: get('night-sky-label').textContent, color: get('night-sky-label').style.getPropertyValue('--sky-color'),
        time: get('night-utc').textContent, rate: get('night-zhr').textContent,
        radiant: get('night-track').style.getPropertyValue('--night-radiant-band'),
        shade: get('night-curve').style.backgroundImage, curve: get('night-curve-line').getAttribute('d'),
        projection: get('night-curve-line').getAttribute('transform'),
      };
    };
    const prior = getFeedback('night-track').style.getPropertyValue('--night-sky-band');
    getFeedback('calendar-next').click();
    const band = getFeedback('night-track').style.getPropertyValue('--night-sky-band');
    const slider = getFeedback('night-range');
    getFeedback('night-zoom').click();
    slider.value = 50;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    window.firstClock = readClock();
    window.immediate = getFeedback('night-controls').ariaBusy === 'true' &&
      band.startsWith('linear-gradient') && band !== prior && firstClock.radiant.startsWith('linear-gradient') &&
      firstClock.color && firstClock.shade && firstClock.curve && firstClock.spoken.includes(firstClock.sky);
  }`);
  assert(await evaluate('immediate'));
  const first = await evaluate('firstClock');
  assert.equal(first.max, '60');
  assert.equal(first.value, '50');
  assert((chinese ? ['月夜', '暗夜', '白天', '黄昏', '黎明', '光污染'] :
    ['Moonlit night', 'Dark night', 'Daylight', 'Dusk', 'Dawn', 'Light pollution']).includes(first.sky));
  await waitFor("getFeedback('night-controls').ariaBusy === 'false'");
  assert.deepEqual(await evaluate('readClock()'), first, 'Refinement must preserve the selected instant and zoom');
  await evaluate("getFeedback('night-time').close()");
}

// A failed transfer must leave each dialog usable and evict only the
// failed resource. The next attempt should succeed without a page reload.
export async function checkDialogRecovery({ openView, evaluate, waitFor }, width, height, language) {
  const chinese = language === 'zh-CN';
  await openView(width, height, language, 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  await evaluate(`{
    window.getDialog = id => document.getElementById(id);
    const fetchResource = window.fetch;
    const attempted = new Set();
    window.fetch = (url, options) => {
      const path = new URL(url, location.href).pathname;
      if (!/(world-land.json|places.json|credits.*html)$/.test(path) || attempted.has(path)) {
        return fetchResource(url, options);
      }
      attempted.add(path);
      if (!options?.signal) throw Error('Missing transfer deadline');
      return new Promise(resolve => window.failTransfer = () => {
        // DOMParser would repair this short article and cache partial topics.
        resolve(path.includes('credits') && document.documentElement.lang === 'zh-CN'
          ? new Response('<article class="credits-content"><p data-info-overview>Partial</p><h2>Missing')
          : new Response(null, { status: 503 }));
      });
    };
    getDialog('open-peak-map').click();
  }`);
  assert.equal(await evaluate("getDialog('map-status').textContent"), chinese ? '正在加载地图…' : 'Loading map…');
  await evaluate('failTransfer()');
  await waitFor("getDialog('world-map').ariaBusy === 'false'");
  assert(await evaluate(`getDialog('map-status').textContent.includes('${chinese ? '重试' : 'retry'}')
    && getDialog('map-status').scrollHeight <= getDialog('map-status').clientHeight + 1`));
  await evaluate(`getDialog('world-map').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
  assert(await evaluate("!getDialog('map-target-pin').hidden"));
  await evaluate("getDialog('peak-map').close(); getDialog('open-peak-map').click()");
  await waitFor("getDialog('world-map').ariaBusy === 'false'");
  assert(!await evaluate(`getDialog('map-status').textContent.includes('${chinese ? '重试' : 'retry'}')`));
  if (await evaluate("getDialog('map-search').checkVisibility()")) {
    await evaluate(`const input = getDialog('map-search');
      input.focus();
      input.value = 'Hong Kong';
      input.dispatchEvent(new Event('input'));`);
    assert.equal(await evaluate("getDialog('map-search-status').textContent"), chinese ? '正在加载地点…' : 'Loading places…');
    await evaluate('failTransfer()');
    await waitFor(`getDialog('map-search-status').textContent.includes('${chinese ? '暂不可用' : 'unavailable'}')`);
    await evaluate("getDialog('map-search').dispatchEvent(new Event('input'))");
    await waitFor("getDialog('map-search-results').childElementCount > 0");
  }
  await evaluate("getDialog('peak-map').close(); getDialog('open-info').click()");
  assert.equal(await evaluate("getDialog('info-status').textContent"), chinese ? '正在加载…' : 'Loading…');
  await evaluate('failTransfer()');
  await waitFor("!getDialog('info-retry').hidden");
  await evaluate("getDialog('info-retry').click()");
  await waitFor("!getDialog('info-index').hidden");
  await evaluate("getDialog('info-menu').close()");
}
