// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

export async function checkMilkyWay({ send, evaluate, openView, waitFor }) {
  const resources = "performance.getEntriesByType('resource')";
  const models = resources + ".filter(r => r.name.includes('/skydata/galaxy.bin')).length";
  const tiles = path => resources + ".some(r => r.name.includes('/surveys/" + path + "/') && new URL(r.name).pathname.endsWith('.webp'))";
  const layer = 'engine.core.milkyway';

  async function select(mode) {
    await waitFor("location.hash.includes('fov=')");
    await evaluate(`{
      const view = new URLSearchParams(location.hash.slice(1));
      view.set('milky-way', '${mode}');
      location.hash = view;
    }`);
    await waitFor(`${layer}.visible === ${mode !== 'off'} && ${layer}.show_contours === ${mode === 'contours'}`);
  }

  await openView(390, 690, 'en', 'perseids');
  const preferred = await evaluate("import('./sky/milky-way.js').then(m => m.preferredRenderer)");
  assert(['gaia', 'atlas'].includes(preferred));
  const gaia = preferred === 'gaia';
  if (gaia) await waitFor(layer + '.use_catalog');
  assert.equal(await evaluate(layer + '.use_catalog'), gaia);
  if (!gaia) await waitFor(tiles('milkyway'));
  assert.equal(await evaluate(tiles('milkyway')), !gaia);
  assert.equal(await evaluate(tiles('milkyway-contours')), false);
  await select('off');
  await select('contours');
  await waitFor(tiles('milkyway-contours'));
  await select('diffuse');
  if (gaia) await waitFor(layer + '.use_catalog');
  assert.equal(await evaluate(layer + '.use_catalog'), gaia);
  assert.equal(await evaluate(models), Number(gaia));
  assert.equal(await evaluate('engine.glContext.getError()'), 0);

  if (!gaia) return;
  // A bad model must not block startup or trigger repeated requests.
  const broken = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalFetch = window.fetch;
    window.modelRequests = 0;
    window.fetch = (url, options) => {
      if (!String(url).includes('/skydata/galaxy.bin')) return originalFetch(url, options);
      window.modelRequests++;
      return Promise.resolve(new Response('broken model'));
    };
  ` });
  try {
    await openView(600, 300, 'zh-CN', 'perseids');
    await waitFor(tiles('milkyway'));
    await select('off');
    await select('diffuse');
    assert.equal(await evaluate(layer + '.use_catalog'), false);
    assert.equal(await evaluate('window.modelRequests'), 1);
    assert.equal(await evaluate('engine.glContext.getError()'), 0);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', broken);
  }
}
