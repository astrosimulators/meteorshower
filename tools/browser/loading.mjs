// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

// Assert native registration and uploaded slots after interrupted transfers.
export async function checkResourceRecovery({ send, evaluate, openView, waitFor }) {
  const inject = await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + interrupt.toString() + ')()' });
  try {
    for (const [width, height, language] of [[300, 550, 'en'], [600, 300, 'zh-CN']]) {
      await openView(width, height, language, 'leonids-2001');
      await waitFor("document.getElementById('startup-screen').hidden");
      await evaluate("document.getElementById('open-sky-controls').click()");
      await evaluate("document.getElementById('toggle-constellations').click()");
      await waitFor("!document.getElementById('panorama-retry').hidden");
      assert.equal(await evaluate("engine.core.landscapes.current_id"), 'high-tatras');
      assert.equal(await evaluate("attempts['surface.webp']"), 3, 'Limit automatic requests');
      assert.equal(await evaluate("attempts['Npix5.webp']"), 2);
      assert.equal(await evaluate("attempts['index.json']"), 2);
      await waitFor("guideCount() === 88");
      if (language === 'zh-CN') await waitFor("attempts['NotoSansSC-sky.ttf'] === 2");
      assert(await evaluate("document.querySelector('#sky-controls .dialog-scroll').scrollWidth <= innerWidth"));
      const slots = await evaluate('uploaded.slice().sort((a,b) => a-b)');
      assert.deepEqual(slots, Array.from({ length: 12 }, (_, i) => i));
      await evaluate("window.recovered = true; document.querySelector('[data-panorama=high-tatras]').click()");
      await waitFor('uploaded.length === 13 && document.getElementById("panorama-retry").hidden');
      assert.equal(await evaluate('uploaded.at(-1)'), 12, 'Only the missing lighting atlas needs upload');
      assert.equal(await evaluate("attempts['surface.webp']"), 4);
      assert.equal(await evaluate('engine.glContext.getError()'), 0);
    }
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', inject);
  }
}

function interrupt() {
  const originalFetch = window.fetch;
  const attempts = window.attempts = {};
  window.fetch = async (url, options) => {
    const path = new URL(url, location.href).pathname;
    const file = path.split('/').at(-1);
    if (path.includes('/high-tatras/') || path.endsWith('/western/index.json') || path.endsWith('.ttf')) {
      const count = attempts[file] = (attempts[file] ?? 0) + 1;
      if (file === 'surface.webp' && !window.recovered) return new Response('', { status: 503 });
      if (count === 1 && file === 'NotoSansSC-sky.ttf') throw Error('Font offline');
      if (count === 1 && ['Npix5.webp', 'index.json'].includes(file)) return new Response('truncated');
    }
    return originalFetch(url, options);
  };
  window.uploaded = [];
  window.observePanorama = engine => {
    const upload = engine._prototype_upload_landscape;
    let active;
    engine._prototype_upload_landscape = (handle, slot, ...args) => {
      active ??= handle;
      const ok = upload(handle, slot, ...args);
      if (ok && handle === active) window.uploaded.push(slot);
      return ok;
    };
    window.guideCount = () => {
      const guides = engine.core.constellations.listObjs(engine.observer, 99, () => true);
      guides.forEach(guide => guide.destroy());
      return guides.length;
    };
  };
}
