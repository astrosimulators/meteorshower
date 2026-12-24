// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

const degrees = '(engine.core.fov * 180 / Math.PI)';
const at = fov => `Math.abs(${degrees} - ${fov}) < 1e-6`;
const shared = fov => `new URLSearchParams(location.hash.slice(1)).get('fov') === '${fov}'`;

async function checkPinch({ send, waitFor, evaluate }, width, height) {
  const touch = (type, radius) => send('Input.dispatchTouchEvent', {
    type, touchPoints: radius ? [-1, 1].map((side, id) => ({
      id, x: width / 2 + side * radius, y: height * 0.4,
    })) : [],
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  try {
    // Overshoot, reverse without lifting, then return to each stop.
    for (const [start, end, back, limit] of [[115, 20, 25, 185], [20, 115, 100, 45]]) {
      await touch('touchStart', start);
      await touch('touchMove', end);
      await waitFor(at(limit));
      await touch('touchMove', back);
      await waitFor(at(limit * end / back));
      await touch('touchMove', end);
      await waitFor(at(limit));
      await touch('touchEnd');
      await waitFor(shared(limit));
      assert.equal(await evaluate('visualViewport.scale'), 1);
    }
  } finally {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
}

async function checkDesktop({ send, evaluate, waitFor }, width, height) {
  const wheel = deltaY => send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x: width * 0.4, y: height * 0.45, deltaX: 0, deltaY,
  });
  const pointing = '[engine.observer.yaw, engine.observer.pitch]';
  for (const [delta, limit] of [[240, 185], [-240, 45]]) {
    for (let i = 0; i < 20; i++) await wheel(delta);
    await waitFor(at(limit));
    const before = await evaluate(pointing);
    await wheel(delta);
    await waitFor(shared(limit));
    assert.deepEqual(await evaluate(pointing), before, 'Wheel overshoot moved the sky');
    await wheel(-delta);
    await waitFor(`!(${at(limit)})`);
  }

  await evaluate("document.getElementById('stel-canvas').focus()");
  for (const [key, limit] of [['-', 185], ['+', 45], ['PageDown', 185], ['PageUp', 45]]) {
    for (let i = 0; i < 17; i++) {
      for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key });
    }
    await waitFor(at(limit));
  }
  await evaluate("document.getElementById('open-sky-controls').focus()");
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '-' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '-' });
  assert(await evaluate(at(45)), 'Keyboard navigation escaped the focused control');
}

export async function checkZoom(session, width, height, mobile, language) {
  const { send, openView, waitFor, evaluate } = session;
  await openView(width, height, language, 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  assert(await evaluate(at(120)));
  // Observe every change, including writes between frames.
  await evaluate(`window.zoomSamples = [];
    engine.core.change('fov', () => zoomSamples.push(${degrees}));`);
  if (mobile) await checkPinch(session, width, height);
  else await checkDesktop(session, width, height);
  await evaluate('engine.zoomTo(7, 0.1)');
  await waitFor(at(185));
  await evaluate('engine.zoomTo(0.02, 0)');
  assert(await evaluate(at(45)));
  await evaluate('engine.core.fov = 9');
  assert(await evaluate(at(185)));
  await evaluate('engine.core.fov = 0.01');
  assert(await evaluate(at(45)));
  for (const [key, limit] of [[267, 185], [266, 45]]) {
    await evaluate(`engine._core_on_key(${key}, 1)`);
    await waitFor(at(limit));
    await evaluate(`engine._core_on_key(${key}, 0)`);
  }
  for (const [input, limit] of [[360, 185], [1, 45]]) {
    await evaluate(`{
      const p = new URLSearchParams(location.hash.slice(1));
      p.set('fov', ${input});
      p.set('az', ${limit});
      location.hash = p;
    }`);
    await waitFor(`${at(limit)} && ${shared(limit)}`);
    assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('az')"), String(limit));
  }
  const samples = await evaluate('zoomSamples');
  assert(samples.length && samples.every(x => x >= 45 - 1e-6 && x <= 185 + 1e-6), JSON.stringify(samples));
  await send('Emulation.setDeviceMetricsOverride', { width: height, height: width, deviceScaleFactor: 2, mobile });
  await waitFor(`innerWidth === ${height} && innerHeight === ${width}`);
  assert(await evaluate(at(45)));
  await send('Page.reload', { ignoreCache: true });
  await waitFor("window.engine && document.getElementById('startup-screen').hidden");
  assert(await evaluate(at(45)));
  assert.equal(await evaluate('engine.glContext.getError()'), 0);
  console.log(`Camera limits, reversal, links and rotation passed · ${width} × ${height} · ${language}`);
}
