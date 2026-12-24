// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Keep requests pending. An immediate failure would unblock a render-blocking stylesheet.
async function checkInlineSplash({ site, send, evaluate, waitFor }) {
  try {
    const patterns = ['Stylesheet', 'Script', 'Image', 'Font'].map(resourceType => ({ resourceType }));
    await send('Fetch.enable', { patterns });
    // A saved choice takes precedence at first paint. Otherwise use the browser language.
    for (const [browser, saved, lang, width, height] of [
      ['zh-TW', 'en', 'en', 600, 300],
      ['en-US', 'zh-CN', 'zh-CN', 300, 550],
      ['zh-CN', null, 'zh-CN', 300, 550],
      ['fr-FR', null, 'en', 600, 300],
      ['zh-HK', 'blocked', 'zh-CN', 300, 550],
    ]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
      await send('Page.navigate', { url: 'about:blank' });
      const preferences = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        Object.defineProperty(navigator, 'language', { value: ${JSON.stringify(browser)} });
        Object.defineProperty(window, 'localStorage', { get() {
          const saved = ${JSON.stringify(saved)};
          if (saved === 'blocked') throw new DOMException('Storage unavailable', 'SecurityError');
          return { getItem: key => key === 'meteor-planetarium-language' ? saved : null };
        } });
      ` });
      try {
        await send('Page.navigate', { url: site.href });
        await waitFor('window.meteorStartup !== undefined');
      } finally {
        await send('Page.removeScriptToEvaluateOnNewDocument', preferences);
      }
      await waitFor("performance.getEntriesByName('first-contentful-paint').length");
      const splash = await evaluate(`(() => {
        const visible = svg => svg.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          svg.getBBox().width > 0 && svg.getBoundingClientRect().height > 0;
        const titles = [...document.querySelectorAll('#startup-title svg')].filter(visible);
        const start = new TouchEvent('touchstart', { bubbles: true, cancelable: true,
          touches: [new Touch({ identifier: 0, target: document.body, clientX: 20, clientY: 20 })] });
        return {
          firstTouchClaimed: !document.body.dispatchEvent(start),
          lang: document.documentElement.lang,
          logo: visible(document.querySelector('svg.startup-logo')),
          titles: titles.map(svg => svg.dataset.wordmark),
          status: document.getElementById('loading-sky').innerText.trim(),
          skyHidden: getComputedStyle(document.getElementById('stage')).visibility === 'hidden',
        };
      })()`);
      assert.deepEqual(splash, {
        firstTouchClaimed: true,
        lang, logo: true, titles: [lang], status: lang === 'en' ? 'Loading sky…' : '正在加载星空…', skyHidden: true,
      });
    }
  } finally {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Fetch.disable');
  }
}

async function checkFailedImport({ site, send, evaluate, waitFor, errors, openWithLanguage }) {
  const url = new URL(site);
  url.hash = 'shower=leonids-1966';
  await send('Network.setBlockedURLs', { urls: ['*/app.js*'] });
  try {
    await openWithLanguage(url, 'zh-CN');
    await waitFor("document.getElementById('stage')?.dataset.startup === 'error'");
    assert.deepEqual(await evaluate(`(() => {
      const retry = document.getElementById('startup-retry');
      return [retry.href, retry.textContent, retry.hidden, document.getElementById('startup-progress').hidden];
    })()`), [url.href, '重试', false, true]);
    const injected = errors.findIndex(message => String(message).includes('Could not load viewer-module'));
    assert(injected >= 0);
    errors.splice(injected, 1);
  } finally {
    await send('Network.setBlockedURLs', { urls: [] });
    await send('Page.navigate', { url: 'about:blank' });
  }
}

// Compare the stellar layer against the same dark frame with stars hidden.
// A catalog restricted to one HEALPix region can still contain hundreds
// of stars. Require a visible contribution in all four sky quadrants.
async function starCoverage() {
  const { glContext: gl, core } = window.engine;
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const side = 2 * Math.floor(Math.min(w, h) / 3);
  function frame() {
    return new Promise(resolve => {
      const present = engine.presentScene;
      engine.presentScene = (...args) => {
        engine.presentScene = present;
        present(...args);
        const pixels = new Uint8Array(side * side * 4);
        gl.readPixels((w - side) / 2, (h - side) / 2, side, side, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        resolve(pixels);
      };
    });
  }
  const sky = await frame();
  let background;
  try {
    core.stars.visible = false;
    background = await frame();
  } finally {
    core.stars.visible = true;
  }
  const counts = [0, 0, 0, 0];
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const i = 4 * (y * side + x) + 1;
      if (sky[i] - background[i] > 24)
        counts[Number(x >= side / 2) + 2 * Number(y >= side / 2)]++;
    }
  }
  return counts;
}

// A stale or interrupted data response must enter the normal retry state
// before GL, animation callbacks or meteor workers are started.
async function checkInvalidSkyData({ site, send, evaluate, waitFor, errors, openWithLanguage }) {
  // The wide Okinawa view exposed partial loading on an iPhone.
  const view = new URL(site);
  view.hash = 'shower=leonids-2001&utc=2001-11-18T20%3A24%3A46.506Z&peak=2'
    + '&az=161.543346&alt=83.646964&fov=184.387528&lat=26.5&lon=128&elevation=0'
    + '&zhr=0&r=2.1&panorama=high-tatras&twinkle=off';
  await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 744, deviceScaleFactor: 3, mobile: true });
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalFetch = window.fetch;
    window.fetch = (input, ...args) => String(input).includes('stars.bin')
      ? Promise.resolve(new Response(new Uint8Array(8)))
      : originalFetch(input, ...args);
  ` });
  try {
    await openWithLanguage(view, 'en');
    await waitFor("document.getElementById('stage')?.dataset.startup === 'error'");
    assert(await evaluate("!document.getElementById('startup-retry').hidden && !window.engine && !renderedFrames"));
    assert(await evaluate("document.getElementById('startup-error').checkVisibility()"));
    const injected = errors.findIndex(message => String(message).includes('Invalid sky data in stars.bin'));
    assert(injected >= 0);
    errors.splice(injected, 1);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }

  await evaluate("document.getElementById('startup-retry').click()").catch(() => {});
  await waitFor("window.engine && document.getElementById('startup-screen').hidden");
  const counts = await evaluate('(' + starCoverage.toString() + ')()');
  assert(counts.every(count => count > 100), 'Incomplete stellar field after retry ' + counts);
}

export async function checkStartup(session) {
  await checkInlineSplash(session);
  await checkFailedImport(session);
  await checkInvalidSkyData(session);
  const { site, errors, send, evaluate, waitFor, appReady, openWithLanguage } = session;
  // Pause the three startup milestones independently without using network timing.
  const hold = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.startupTest = { engine: false, stars: false, worker: false };
    const BrowserWorker = window.Worker;
    window.Worker = class extends BrowserWorker {
      set onmessage(callback) {
        super.onmessage = event => {
          if (!event.data.ready) return callback(event);
          startupTest.startWorker = () => {
            callback(event);
            startupTest.worker = true;
          };
        };
      }
    };
  ` });
  const url = new URL(site);
  url.hash = 'shower=leonids-1966';
  try {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 690, deviceScaleFactor: 2, mobile: true });
    await openWithLanguage(url, 'en');
    await waitFor("window.startupTest?.startEngine");
    const disabled = `['open-shower-editor', 'open-peak-map', 'open-night-time', 'open-share',
      'hide-controls', 'bortle-range'].every(id => document.getElementById(id).disabled)`;
    const state = "document.getElementById('stage').dataset.startup";
    const statusCenter = `(() => {
      const { x, y, width, height } = document.getElementById('startup-status').getBoundingClientRect();
      return [x + width / 2, y + height / 2];
    })()`;
    const loadingCenter = await evaluate(statusCenter);
    const loadingElements = `['startup-title', 'startup-progress', 'startup-status'].map(id =>
      document.getElementById(id).getBoundingClientRect().y)`;
    const positions = await evaluate(loadingElements);
    await evaluate("document.getElementById('startup-shower').textContent = ''");
    assert.deepEqual(await evaluate(loadingElements), positions);
    await evaluate("document.getElementById('startup-shower').textContent = '1966 Leonids'");
    const blocked = "document.getElementById('stage').inert && !document.getElementById('startup-screen').hidden";
    assert.equal(await evaluate(state), 'sky');
    assert(await evaluate(disabled));
    assert(await evaluate(blocked));
    assert(await evaluate("document.getElementById('preparing-meteors').hidden"));
    assert.equal(await evaluate("document.getElementById('startup-shower').textContent"), '1966 Leonids');
    await evaluate("document.getElementById('open-info').focus()");
    assert.notEqual(await evaluate('document.activeElement.id'), 'open-info');

    await evaluate("startupTest.startEngine(); undefined");
    await waitFor("startupTest.engine && renderedFrames > 1 && startupTest.startWorker");
    assert.deepEqual(await evaluate(`performance.getEntriesByType('resource')
      .filter(r => r.name.includes('/stellarium-web-engine.wasm')).map(r => r.name)`),
      [await evaluate("document.getElementById('sky-wasm').href")], 'The viewer should consume the single WASM preload');
    assert(await evaluate(disabled));
    assert.equal(await evaluate(state), 'sky');
    const catalog = await evaluate("performance.getEntriesByType('resource').map(r => new URL(r.name).pathname)");
    assert.equal(catalog.filter(path => path.endsWith('/skydata/stars.bin')).length, 1);
    assert(!catalog.some(path => path.endsWith('.eph')));
    await evaluate("startupTest.stars = true");
    await waitFor(`${state} === 'meteors'`);
    assert(await evaluate(disabled));
    assert(await evaluate(blocked));
    assert.equal(await evaluate(appReady), false);
    assert((await evaluate(statusCenter)).every((coordinate, i) => Math.abs(coordinate - loadingCenter[i]) < 0.5));
    assert(await evaluate("!document.getElementById('preparing-meteors').hidden"));
    // A same-page shared view can arrive while the worker is starting.
    const custom = '#shower=custom&utc=2001-11-18T18%3A16%3A00.000Z&radiant-ra=110&radiant-dec=25'
      + '&az=60&alt=40&fov=94&lat=26.5&lon=128&elevation=0&zhr=4321&r=2.5&speed=23';
    await evaluate(`location.hash = '${custom}'`);
    await delay(80);
    const startedFade = await evaluate(`(() => {
      startupTest.startWorker();
      const screen = document.getElementById('startup-screen');
      const fade = screen.getAnimations().find(animation => animation.transitionProperty === 'opacity');
      fade?.pause(); // A suspended transition must still release the ready viewer.
      return !screen.hidden && screen.inert && Boolean(fade);
    })()`);
    assert(startedFade);
    await waitFor(appReady);
    await waitFor("document.getElementById('startup-screen').hidden");
    assert.equal(await evaluate(state), '');
    assert.equal(await evaluate(blocked), false);
    await waitFor("document.getElementById('active-shower').textContent === 'Custom shower' && location.hash.includes('zhr=4321')");
    await evaluate("location.hash = 'shower=leonids-1966'");
    await waitFor("location.hash.includes('shower=leonids-1966&') && location.hash.includes('fov=120')");
    assert(await evaluate("document.getElementById('startup-screen').hidden && !document.getElementById('open-shower-editor').disabled"));

    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.reload');
    await waitFor("window.startupTest?.startEngine");
    await evaluate("startupTest.startEngine(); undefined");
    await waitFor("startupTest.startWorker");
    await evaluate(`window.sawPreparing = false;
      new MutationObserver(() => {
        if (document.getElementById('stage').dataset.startup === 'meteors') sawPreparing = true;
      }).observe(document.getElementById('stage'), { attributes: true });
      startupTest.startWorker();
      startupTest.stars = true;`);
    await waitFor(appReady);
    assert(await evaluate("document.getElementById('startup-screen').hidden && !sawPreparing"));
    await send('Emulation.setEmulatedMedia', { features: [] });

    await send('Page.reload');
    await waitFor("window.startupTest?.failEngine");
    await evaluate("startupTest.failEngine()");
    await waitFor(`${state} === 'error'`);
    assert(await evaluate(blocked));
    assert(await evaluate("!document.getElementById('startup-retry').hidden && document.getElementById('startup-progress').hidden"));
    assert.equal(await evaluate("document.getElementById('startup-retry').href"),
      await evaluate("location.href"));
    await evaluate("document.getElementById('startup-retry').click()").catch(() => {});
    await waitFor(`${state} === 'sky' && window.startupTest?.startEngine`);
    await evaluate("startupTest.startEngine(); startupTest.stars = true; undefined");
    await waitFor("startupTest.startWorker");
    await evaluate("startupTest.startWorker()");
    await waitFor(appReady);
    assert.equal(await evaluate("document.getElementById('active-shower').textContent"), '1966 Leonids');
    const injected = errors.findIndex(message => String(message).includes('Simulated engine startup failure'));
    assert(injected >= 0);
    errors.splice(injected, 1);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', hold);
  }
}

export async function checkRecovery({ evaluate, waitFor, appReady }) {
  await evaluate(`document.getElementById('hide-controls').click();
    engine.core.observer.yaw = 1.2;
    engine.core.observer.pitch = 0.6;
    engine.core.fov = 2.1;
    // Lose the context between update and draw, before the browser delivers
    // webglcontextlost. A failed draw must offer the same recovery.
    const before = engine.beforeRender;
    const ext = engine.glContext.getExtension('WEBGL_lose_context');
    engine.beforeRender = timestamp => {
      before(timestamp);
      ext.loseContext();
    };`);
  await waitFor("!document.querySelector('#viewer-error').hidden");
  assert(await evaluate(`document.getElementById('show-controls').hidden &&
    document.getElementById('reload-view').checkVisibility()`));
  const failed = await evaluate(`({
    frames: renderedFrames,
    ready: document.querySelector('#stage').dataset.ready,
    url: document.querySelector('#reload-view').href,
    message: document.querySelector('#viewer-error-message').textContent,
  })`);
  await delay(400);
  assert.equal(await evaluate('renderedFrames'), failed.frames);
  assert.equal(failed.ready, 'false');
  assert.match(failed.message, /interrupted/);
  const fields = new URLSearchParams(new URL(failed.url).hash.slice(1));
  assert(Math.abs(Number(fields.get('fov')) - 2.1 * 180 / Math.PI) < 0.000001);
  await evaluate("document.querySelector('#reload-view').click()").catch(() => {});
  await waitFor(appReady);
  const reopened = await evaluate('({ fov: engine.core.fov, lost: engine.glContext.isContextLost() })');
  assert(!reopened.lost && Math.abs(reopened.fov - 2.1) < 0.000001);
}

export async function checkReloadSnapshot({ evaluate, waitFor, openView }) {
  await openView(390, 690, 'en', 'leonids-2001');
  await waitFor("new URLSearchParams(location.hash.slice(1)).has('az')");
  // Simulate two backgroundings within one URL publication interval.
  const snapshots = await evaluate(`(() => {
    const { observer } = engine.core;
    const yaw = observer.yaw;
    const save = () => {
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      return sessionStorage.getItem('meteor-planetarium-reload-view');
    };
    observer.yaw = yaw + 0.1;
    const pending = save();
    observer.yaw = yaw;
    return [Boolean(pending), save()];
  })()`);
  assert.deepEqual(snapshots, [true, null], 'Returning to the published view must clear the stale camera snapshot');
}

export async function checkAnnualViewRestore({ evaluate }) {
  // A shared location belongs to that view. The next shower opens at its own peak.
  const before = await evaluate("Number(new URLSearchParams(location.hash.slice(1)).get('lat'))");
  await evaluate("document.querySelector('#open-showers').click()");
  await evaluate("document.querySelector('[data-preset=perseids]').click()");
  const latitude = await evaluate("Number(new URLSearchParams(location.hash.slice(1)).get('lat'))");
  assert.notEqual(latitude, before);
  await evaluate("document.querySelector('#open-peak-map').click()");
  assert(await evaluate("document.querySelector('#map-peaks [aria-current=true]') !== null"));
  await evaluate("document.querySelector('#peak-map .edit-cancel').click()");
}

// The camera publisher can run between navigation and delivery of hashchange.
// Force that ordering for a bare preset link and for a full shared view.
export async function checkHashNavigation({ evaluate, waitFor, openView }) {
  await openView(600, 300, 'en', 'leonids-2001');
  await waitFor("location.hash.includes('fov=')");
  const shared = await evaluate(`(() => {
    const view = new URLSearchParams(location.hash.slice(1));
    view.set('fov', '87');
    view.set('roll', '-8');
    view.set('r', '1.7');
    return '#' + view;
  })()`);
  for (const [hash, shower] of [['#shower=leonids-1966', 'leonids-1966'], [shared, 'leonids-2001']]) {
    await evaluate(`document.getElementById('open-night-time').click();
      {
        const current = location.href;
        location.hash = ${JSON.stringify(hash)};
        history.replaceState(history.state, '', current);
      }`);
    await waitFor(`!document.querySelector('dialog[open]') &&
      document.querySelector('.shower-option[aria-current]').dataset.preset === '${shower}'`);
  }
  const fields = new URLSearchParams((await evaluate('location.hash')).slice(1));
  assert.deepEqual(['fov', 'roll', 'r'].map(key => fields.get(key)), ['87', '-8', '1.7']);

  const note = "document.getElementById('event-note').textContent";
  await evaluate("location.hash = 'shower=perseids&year=2028&utc=broken'");
  await waitFor(note + ".includes('Invalid link')");
  assert.equal(await evaluate('location.hash'), '#' + fields);
  // An invalid link must leave a live edit intact and explain what happened
  // inside the modal. The normal viewer message is hidden behind the panel.
  await evaluate("document.getElementById('open-night-time').click()");
  const before = await evaluate(`(() => {
    const slider = document.getElementById('night-range');
    slider.value = slider.min;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    return slider.value;
  })()`);
  await evaluate("location.hash = 'shower=missing'");
  await waitFor("document.querySelector('#night-time[open] .event-note')?.checkVisibility({ checkOpacity: true })");
  assert.equal(await evaluate("document.getElementById('night-range').value"), before);
  await evaluate("document.querySelector('#night-time .edit-cancel').click()");
  assert.equal(await evaluate('location.hash'), '#' + fields);
  assert.equal(await evaluate("document.querySelector('dialog .event-note')"), null);
  await evaluate("document.getElementById('open-showers').click(); location.hash = 'shower=bad'");
  await waitFor("document.querySelector('#shower-menu[open] .event-note')?.textContent.includes('Invalid link')");
  await evaluate("document.querySelector('#shower-menu .dialog-close').click()");
  await waitFor("!document.querySelector('dialog .event-note')");
  await evaluate("document.getElementById('hide-controls').click(); location.hash = 'shower=geminids&year=2027'");
  await waitFor("location.hash.includes('shower=geminids&year=2027&')");
  assert(await evaluate("document.getElementById('open-night-time').checkVisibility()"));
  assert.equal(await evaluate(note), '');

  await openView(300, 550, 'zh-CN', 'perseids&year=2028&utc=broken');
  await waitFor(note + ".includes('链接无效')");
  await waitFor("location.hash.startsWith('#shower=leonids-1966&')");
  assert(await evaluate("document.getElementById('event-note').scrollWidth <= innerWidth"));
}
