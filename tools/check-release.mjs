// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the actual bundles. No dynamic imports from the unbundled source tree.
import assert from 'node:assert/strict';
import { checkPickerJourney } from './browser/picker-journey.mjs';
import { openViewerSession, instrumentViewer } from './browser/session.mjs';

const session = await openViewerSession(new URL(process.argv[2]));
const { openView, waitFor, evaluate } = session;

async function checkGraphicsFailure(language, width, height) {
  const { send, errors, openWithLanguage, site } = session;
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  const failures = [
    ['WebGL 2 is unavailable', `
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : getContext.call(this, type, ...args);
      };`],
    ['Half-float color buffers are unavailable', `
      const getExtension = WebGL2RenderingContext.prototype.getExtension;
      WebGL2RenderingContext.prototype.getExtension = function (name) {
        return /^EXT_color_buffer_(half_)?float$/i.test(name) ? null : getExtension.call(this, name);
      };`],
  ];
  for (const [message, source] of failures) {
    const script = await send('Page.addScriptToEvaluateOnNewDocument', { source });
    try {
      await openWithLanguage(site, language);
      await waitFor("document.getElementById('stage')?.dataset.startup === 'error'");
      const text = await evaluate("document.getElementById('startup-status').innerText");
      assert(text.includes(language === 'en' ? 'Try another browser' : '请尝试其他浏览器'), text);
      assert(await evaluate(`!renderedFrames && document.getElementById('startup-retry').checkVisibility()
        && document.getElementById('startup-screen').scrollWidth <= innerWidth`));
      const expected = errors.findIndex(error => String(error).includes(message));
      assert(expected >= 0, String(errors));
      errors.splice(expected, 1);
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', script);
    }
  }
}

async function checkNotices() {
  const url = await evaluate("document.querySelector('#info-content [data-notices-link]')?.href");
  assert.equal(url, new URL('notices.html', session.site).href);
  assert.equal(await evaluate(`performance.getEntriesByName(${JSON.stringify(url)}).length`), 0);
  await session.send('Page.navigate', { url });
  await waitFor("document.readyState === 'complete' && !!document.querySelector('main.notices')");
  assert.equal(await evaluate("document.querySelector('[data-source-link]').href"), process.argv[3]);
  await evaluate("document.querySelectorAll('summary').forEach(summary => summary.click())");
  assert(await evaluate("document.querySelector('#webp pre').innerText.includes('Google Inc.')"));
  assert(await evaluate("document.querySelector('#noto pre').innerText.includes('2019 Google')"));
  for (const [width, height] of [[300, 550], [600, 300]]) {
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Notice page overflow');
    assert(await evaluate(`Array.from(document.querySelectorAll('pre')).every(
      el => el.clientHeight > 0 && el.scrollWidth <= el.clientWidth)`), 'Hidden or overflowing legal text');
  }
}

try {
  await instrumentViewer(session);
  for (const language of ['en', 'zh-CN']) {
    await checkGraphicsFailure(language, 300, 550);
    await checkGraphicsFailure(language, 600, 300);
  }
  for (const [language, width, height] of [['en', 300, 550], ['zh-CN', 600, 300]]) {
    await openView(width, height, language, undefined, { diagnostics: false });
    await waitFor("renderedFrames > 2 && document.getElementById('startup-screen').hidden");
    assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('shower')"), 'leonids-1966');
    const appName = language === 'en' ? 'Meteor Shower Simulator' : '流星雨模拟器';
    assert.equal(await evaluate('document.title'), appName);
    await waitFor(`(() => {
      const guides = engine.core.constellations.listObjs(engine.observer, 99, () => true);
      guides.forEach(guide => guide.destroy());
      return guides.length === 88;
    })()`);
    await evaluate(`document.getElementById('open-sky-controls').click();
      document.querySelector('[data-panorama="atlantic-cliffs"]').click()`);
    await waitFor("engine.core.landscapes.current_id === 'atlantic-cliffs'");
    await evaluate(`document.getElementById('sky-controls').close();
      document.getElementById('open-info').click()`);
    await waitFor("document.querySelector('#info-topics [data-topic=software]')");
    assert((await evaluate("document.getElementById('info-overview').textContent")).includes(appName));
    await evaluate("document.querySelector('#info-topics [data-topic=software]').click()");
    assert.equal(await evaluate("document.querySelector('#info-content [data-source-link]')?.href"), process.argv[3]);
    assert.equal(await evaluate('engine.glContext.getError()'), 0);
    assert.equal(await evaluate(`performance.getEntriesByType('resource')
      .some(r => /\\/sso\\/sun\\/|source\\.zip/.test(r.name))`), false);
    await checkNotices();
    await checkPickerJourney(session, width, height, language);
  }
  session.verifyResponses();
  console.log('Packaged viewer, graphics errors, panorama switch, pickers, notices and corresponding source passed in both languages.');
} finally {
  await session.close();
}
