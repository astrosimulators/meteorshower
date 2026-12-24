// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

// Observe actual successful texture submissions. A material atlas has the
// same dimensions as a face, so dimensions alone cannot establish readiness.
const observe = `
  window.observePanorama = engine => {
    const upload = engine._prototype_upload_landscape;
    const show = engine._prototype_show_landscape;
    window.uploads = [];
    window.switches = [];
    engine._prototype_upload_landscape = (handle, slot, ...args) => {
      const ok = upload(handle, slot, ...args);
      if (ok) uploads.push({ handle, slot, frame: renderedFrames });
      return ok;
    };
    engine._prototype_show_landscape = handle => {
      const previous = engine.core.landscapes.current_id;
      const ok = show(handle);
      if (ok) switches.push({ previous, id: engine.core.landscapes.current_id,
        slots: uploads.filter(item => item.handle === handle).map(item => item.slot) });
      return ok;
    };
  };`;

export async function checkPanoramaUploads(session) {
  const { send } = session;
  const watch = await send('Page.addScriptToEvaluateOnNewDocument', { source: observe });
  try {
    await checkSwitching(session);
    await checkPanoramaFeedback(session);
    await checkDuringPlacement(session);
    await checkLateFace(session);
    await checkUnavailableDecoder(session);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', watch);
  }
}

const slots = Array.from({ length: 13 }, (_, slot) => slot);

// Hold both the preview and the full-size faces so the renderer cannot
// commit a switch until the test releases that particular landscape.
async function checkPanoramaFeedback({ openView, evaluate, waitFor, send }) {
  const block = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const release = {};
    const waits = new Map(['guereins', 'atlantic-cliffs'].map(id =>
      [id, new Promise(resolve => release[id] = resolve)]));
    const originalFetch = window.fetch;
    window.fetch = async (url, ...args) => {
      const id = String(url).split('/landscapes/')[1]?.split('/')[0];
      if (waits.has(id)) await waits.get(id);
      return originalFetch(url, ...args);
    };
    window.ground = id => document.querySelector('[data-panorama="' + id + '"]');
    window.terrainRows = () => [...document.querySelectorAll('[data-panorama]')];
    window.terrainLayout = () => terrainRows().map(row => {
      const { x, y, width, height } = row.getBoundingClientRect();
      return [x, y, width, height];
    });
    window.terrainState = () => ({
      selected: terrainRows().filter(row => row.ariaPressed === 'true').map(row => row.dataset.panorama),
      busy: terrainRows().filter(row => row.ariaBusy === 'true').map(row => row.dataset.panorama),
      labels: terrainRows().filter(row => !row.querySelector('small').lastElementChild.inert)
        .map(row => row.dataset.panorama),
      displayed: engine.core.landscapes.current_id,
    });` });
  try {
    for (const [width, height, language] of [[300, 550, 'en'], [600, 300, 'zh-CN']]) {
      await openView(width, height, language, 'leonids-2001');
      await waitFor("document.getElementById('startup-screen').hidden");
      await evaluate("document.getElementById('open-sky-controls').click()");
      const layout = await evaluate('terrainLayout()');
      const initial = { selected: ['high-tatras'], busy: [], labels: [], displayed: 'high-tatras' };
      const waiting = { ...initial, selected: ['guereins'], busy: ['guereins'] };
      assert.deepEqual(await evaluate('terrainState()'), initial);
      assert.deepEqual(await evaluate(`ground('atlantic-cliffs').click();
        ground('high-tatras').click(); ground('guereins').click(); terrainState()`), waiting);
      assert.deepEqual(await evaluate('terrainLayout()'), layout);
      await waitFor("terrainState().labels.includes('guereins')");
      assert.deepEqual(await evaluate('terrainState()'), { ...waiting, labels: ['guereins'] });
      for (const lang of ['en', 'zh-CN']) {
        await evaluate(`document.querySelector('[data-language="${lang}"]').click()`);
        const label = lang === 'en' ? 'Loading…' : '加载中…';
        assert((await evaluate("ground('guereins').innerText")).endsWith(label));
        assert.deepEqual(await evaluate('terrainLayout()'), layout);
      }
      if (width > height) {
        // In the narrow two-column variant only the indicator should remain.
        await evaluate("document.documentElement.style.fontSize = '20px'");
        assert(await evaluate(`!ground('guereins').querySelector('small').checkVisibility() &&
          getComputedStyle(ground('guereins'), '::after').visibility === 'visible'`));
        await evaluate("document.documentElement.style.removeProperty('font-size')");
      }
      assert.deepEqual(await evaluate("ground('high-tatras').click(); terrainState()"), initial);
      await evaluate(`ground('atlantic-cliffs').click(); release.guereins();
        document.getElementById('sky-controls').close()`);
      await waitFor("terrainState().labels.includes('atlantic-cliffs')");
      await evaluate("document.getElementById('open-sky-controls').click()");
      assert.deepEqual(await evaluate('terrainState()'), { ...initial, selected: ['atlantic-cliffs'],
        busy: ['atlantic-cliffs'], labels: ['atlantic-cliffs'] });
      await evaluate("release['atlantic-cliffs']()");
      await waitFor("engine.core.landscapes.current_id === 'atlantic-cliffs'");
      assert.deepEqual(await evaluate('terrainState()'), { selected: ['atlantic-cliffs'],
        busy: [], labels: [], displayed: 'atlantic-cliffs' });
      assert.deepEqual(await evaluate('terrainLayout()'), layout);
    }
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', block);
  }
}

async function checkSwitching({ openView, evaluate, waitFor }) {
  await openView(430, 744, 'en', 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  const initial = await evaluate('switches[0]');
  assert.equal(initial.id, 'high-tatras');
  assert.deepEqual(initial.slots.sort((a, b) => a - b), slots);
  await evaluate(`(() => {
    uploads.length = switches.length = 0;
    window.selectGround = id => document.querySelector('[data-panorama="' + id + '"]').click();
    document.getElementById('open-sky-controls').click();
    selectGround('guereins');
    selectGround('high-tatras');
    selectGround('atlantic-cliffs');
  })()`);
  await waitFor("engine.core.landscapes.current_id === 'atlantic-cliffs'");
  await evaluate("selectGround('guereins')");
  await waitFor("engine.core.landscapes.current_id === 'guereins'");
  await evaluate("selectGround('high-tatras')");
  await waitFor("engine.core.landscapes.current_id === 'high-tatras'");
  const { uploads, switches } = await evaluate('({ uploads, switches })');
  assert.deepEqual(switches.map(entry => entry.id), ['atlantic-cliffs', 'guereins', 'high-tatras']);
  assert.equal(switches[0].previous, 'high-tatras');
  for (const entry of switches.slice(0, 2)) {
    assert.deepEqual(entry.slots.sort((a, b) => a - b), slots);
  }
  assert.equal(uploads.length, 26, 'Revisiting terrain must reuse its resident textures');
  const counts = new Map();
  for (const { frame } of uploads) counts.set(frame, (counts.get(frame) ?? 0) + 1);
  assert(Math.max(...counts.values()) <= 3, 'Texture submissions must share the frame budget');
}

async function checkLateFace({ openView, evaluate, waitFor, send }) {
  // Force a missed deadline. Only the missing face should need replacing.
  const hold = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const fetchTerrain = window.fetch;
    window.fetch = async (url, ...args) => {
      if (String(url).includes('/high-tatras/Norder0/Dir0/Npix6.webp')) {
        await new Promise(resolve => window.releaseFace = resolve);
      }
      return fetchTerrain(url, ...args);
    };` });
  try {
    await openView(744, 430, 'zh-CN', 'leonids-2001');
    const first = await evaluate('switches[0]');
    assert.equal(first.id, 'high-tatras');
    assert.deepEqual(first.slots.sort((a, b) => a - b), slots.filter(i => i !== 6));
    await evaluate('releaseFace()');
    await waitFor('uploads.length === 13');
    assert.equal(await evaluate('uploads.at(-1).slot'), 6);
    assert.equal(await evaluate('switches.length'), 1, 'The replacement should keep the same terrain');
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', hold);
  }
}

async function checkUnavailableDecoder({ openView, evaluate, send }) {
  const block = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.Worker = class extends Worker {
      constructor(url, options) {
        if (options?.name === 'panoramas') throw Error('Simulated decoder failure');
        super(url, options);
      }
    };` });
  try {
    await openView(390, 690, 'en', 'leonids-2001');
    assert.equal(await evaluate('engine.core.landscapes.current_id'), 'high-tatras');
    assert.equal(await evaluate('uploads.length'), 0, 'The overview must work independently of the decoder');
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', block);
  }
}

// Start on an unobstructed sightline, then change the ground during
// placement. Only the visible terrain can invalidate a picked direction.
async function checkDuringPlacement({ openView, waitFor, evaluate, send }) {
  const hold = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const getAsset = window.fetch;
    const release = Promise.withResolvers();
    let unavailable = true;
    window.fetch = async (url, ...args) => {
      const path = String(url);
      if (path.includes('/landscapes/guereins/coverage.bin')) await release.promise;
      if (unavailable && path.includes('/landscapes/atlantic-cliffs/')) return new Response('', { status: 404 });
      return getAsset(url, ...args);
    };
    const control = id => document.getElementById(id);
    function switchTo(id) {
      control('open-sky-controls').click();
      document.querySelector('[data-panorama="' + id + '"]').click();
    }
    function pickCenter() {
      control('sky-controls').close();
      control('open-showers').click();
      control('new-custom').click();
      control('stel-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
  ` });
  try {
    await openView(600, 300, 'en', 'leonids-2001');
    await waitFor("control('startup-screen').hidden");
    // All assets, including the overview, fail immediately. No artificial
    // loading grace period, no stale panorama in the frozen camera link.
    assert(await evaluate(`switchTo('atlantic-cliffs'); pickCenter(); location.hash.includes('panorama=atlantic-cliffs')`));
    await waitFor("location.hash.includes('panorama=high-tatras')");
    assert(await evaluate("!document.querySelector('[data-panorama][aria-busy=true]')"));
    assert(await evaluate("!control('set-radiant').disabled"));
    await evaluate("control('cancel-radiant').click()");
    // Choose a ray comfortably inside the second scene's terrain mask.
    await evaluate(`(() => {
      // A known ray clears High Tatras and intersects Guéreins.
      const az = 8 * Math.PI / 180, up = Math.sin(Math.PI / 180);
      if (engine._prototype_terrain_blocked(az, up)) throw Error('Expected clear sky');
      const cos = Math.sqrt(1 - up * up);
      engine.lookAt([cos * Math.cos(az), cos * Math.sin(az), up], 0);
    })()`);
    await waitFor("Math.abs(engine.convertFrame(engine.observer, 'VIEW', 'OBSERVED', [0,0,-1])[2] - Math.sin(Math.PI / 180)) < 1e-5");
    await evaluate("switchTo('guereins'); pickCenter()");
    await waitFor("uploads.length >= 26");
    assert(await evaluate("!control('set-radiant').disabled && engine.core.landscapes.current_id === 'high-tatras'"));
    await evaluate('release.resolve()');
    await waitFor("engine.core.landscapes.current_id === 'guereins'");
    assert(await evaluate("control('set-radiant').disabled && control('radiant-help').innerText.includes('landscape')"));
    await evaluate("control('cancel-radiant').click(); unavailable = false; switchTo('atlantic-cliffs')");
    await waitFor("engine.core.landscapes.current_id === 'atlantic-cliffs'");
    assert(await evaluate("control('panorama-error').hidden"));
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', hold);
  }
}
