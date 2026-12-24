// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { openChromeTestPage } from '../chrome-test-session.mjs';

// One isolated page owns the entire suite, including navigation and reloads.
// Every check receives this session explicitly, so importing a check is inert.
export async function openViewerSession(site) {
  const errors = [];
  const badResponses = [];
  const assetPaths = new Set();
  const { send, evaluate, close } = await openChromeTestPage(({ method, params }) => {
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      errors.push(...params.args.map(argument => argument.value ?? argument.description));
    }
    if (method === 'Network.responseReceived') {
      const { url, status } = params.response;
      if (status >= 400) badResponses.push([status, url]);
      const resource = new URL(url);
      if (resource.origin === site.origin) assetPaths.add(resource.pathname);
    }
  });

  async function waitFor(expression) {
    for (let i = 0; i < 60; i++) {
      if (await evaluate(expression)) return;
      await delay(120);
    }
    throw Error('Timed out waiting for ' + expression);
  }

  const appReady = "document.querySelector('#stage')?.dataset.ready === 'true'";

  async function openWithLanguage(url, language) {
    // Seed the recipient's preference once, leaving later reloads and shared links untouched.
    await send('Page.navigate', { url: 'about:blank' });
    const preference = await send('Page.addScriptToEvaluateOnNewDocument', { source:
      `localStorage.setItem('meteor-planetarium-language', ${JSON.stringify(language)})` });
    try {
      await send('Page.navigate', { url: url.href });
      await waitFor('window.meteorStartup !== undefined');
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', preference);
    }
  }

  async function openView(width, height, language, preset, { diagnostics = true } = {}) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 700 });
    const url = new URL(site);
    if (diagnostics) url.searchParams.set('diagnostics', '1');
    if (preset) url.hash = 'shower=' + preset;
    await openWithLanguage(url, language);
    await waitFor(appReady);
    assert.equal(await evaluate('document.documentElement.lang'), language);
  }

  function verifyResponses() {
    assert.deepEqual(badResponses, []);
    assert.deepEqual(errors.filter(message => !String(message).includes('WebGL context lost')), []);
    assert([...assetPaths].every(path => path.startsWith(site.pathname)));
  }

  return { site, errors, send, evaluate, close, waitFor, appReady, openWithLanguage, openView, verifyResponses };
}

// Some pixel measurements need a larger image of a single object. Configure
// only that test page, after the viewer has restored a normal shared link.
export async function setOpticalTestRange(evaluate, fov) {
  await evaluate(`{
    const rad = Math.PI / 180;
    engine._core_set_fov_limits(5 * rad, 194 * rad);
    engine.core.fov = ${fov} * rad;
  }`);
}

// Install before navigation to observe first paint, pause startup and inject
// the worker/renderer failures exercised by the lifecycle checks.
export async function instrumentViewer({ send }) {
  for (const method of ['Page.enable', 'Runtime.enable', 'Network.enable']) await send(method);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.renderedFrames = 0;
    Object.defineProperty(window, 'StelWebEngine', {
      get() { return this.factory; },
      set(factory) {
        this.factory = options => {
          const { onReady, afterRender } = options;
          options.onReady = module => {
            const startup = window.startupTest;
            if (startup) {
              const catalogReady = module._prototype_star_catalog_ready;
              module._prototype_star_catalog_ready = () => startup.stars && catalogReady();
            }
            window.engine = module;
            window.observePanorama?.(module);
            onReady(module);
            if (startup) startup.engine = true;
          };
          options.afterRender = (...args) => {
            window.renderedFrames++;
            afterRender(...args);
          };
          if (!window.startupTest) return factory(options);
          return new Promise((resolve, reject) => {
            startupTest.startEngine = () => resolve(factory(options));
            startupTest.failEngine = () => reject(new Error('Simulated engine startup failure'));
          });
        };
      },
    });
  ` });
}
