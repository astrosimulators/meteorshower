// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

export async function checkDefaultFraming({ evaluate, openView, waitFor }, width, height, language, preset) {
  await openView(width, height, language, preset, { diagnostics: false });
  await waitFor("document.getElementById('startup-screen').hidden");
  const camera = await evaluate(`(async () => {
    const { createShowerState } = await import('./showers/shower-state.js');
    const { radiantDirection } = await import('./sky/observing.js');
    const { direction, dot, radians } = await import('./math.js');
    const { core, observer } = engine;
    const shower = createShowerState();
    const year = new URLSearchParams(location.hash.slice(1)).get('year');
    shower.select(${JSON.stringify(preset)}, {}, year ? { year: +year } : undefined);
    const settings = shower.current;
    const radiant = engine.convertFrame(observer, 'ICRF', 'OBSERVED',
      radiantDirection(settings, engine.MJD2date(observer.utc).getTime())).slice(0, 3);
    const marker = document.getElementById('radiant-marker');
    const label = document.getElementById('radiant-label');
    const { x, y } = marker.getBoundingClientRect();
    const stage = document.getElementById('stage').getBoundingClientRect();
    const top = document.querySelector('.stage-header').getBoundingClientRect().bottom;
    const bottom = document.querySelector('.shower-dock-details').getBoundingClientRect().top;
    const visible = el => el.checkVisibility({ visibilityProperty: true });
    return {
      markerInView: visible(marker) && visible(label) && x > stage.left && x < stage.right && y > top && y < bottom,
      headerGap: y - top,
      ringDiameter: parseFloat(getComputedStyle(marker, '::before').width),
      horizon: 0.5 + 0.5 * Math.tan(observer.pitch / 2) * Math.min(1, stage.width / stage.height)
        / Math.tan(core.fov / 4),
      offset: Math.acos(dot(radiant, direction(observer.yaw, observer.pitch)) / Math.hypot(...radiant)) / radians,
      shortSide: core.fov / radians,
      roll: observer.roll,
    };
  })()`);
  assert(Math.abs(camera.shortSide - 120) < 1e-6, JSON.stringify(camera));
  // A near-zenith radiant can force the horizon down or change the
  // preferred separation. Only allow this at the actual header boundary.
  const atHeader = Math.abs(camera.headerGap - camera.ringDiameter) < 0.5;
  assert(atHeader || Math.abs(camera.offset - 30) < 1e-4, JSON.stringify(camera));
  assert(camera.horizon > 0.73 && camera.horizon < (atHeader ? 1.06 : 0.85), JSON.stringify(camera));
  assert.equal(camera.roll, 0);
  assert(camera.markerInView, JSON.stringify(camera));
}

export async function checkRadiantOverlay({ evaluate, waitFor, openView }) {
  await openView(390, 690, 'en', 'leonids-1966');
  const covered = "(getComputedStyle(document.getElementById('radiant-marker')).visibility === 'hidden')";
  await waitFor(`!${covered} && !document.getElementById('radiant-marker').hidden`);
  await evaluate(`{
    const { x, y } = document.getElementById('radiant-marker').getBoundingClientRect();
    Object.assign(document.getElementById('open-meteor-diagnostics').style, {
      position: 'fixed', left: (x - 20) + 'px', top: (y - 20) + 'px', width: '40px', height: '40px',
    });
  }`);
  await waitFor(covered);
  await evaluate("document.getElementById('open-meteor-diagnostics').removeAttribute('style')");
  await waitFor(`!${covered}`);
  await openView(300, 550, 'zh-CN', 'leonids-2001');
  await waitFor(`(() => {
    const label = document.getElementById('radiant-label');
    const rect = label.getBoundingClientRect();
    return label.checkVisibility({ visibilityProperty: true }) && rect.left >= 0 && rect.right <= innerWidth;
  })()`);
}

export async function checkSkyOnlyHint({ openView, evaluate, waitFor }) {
  const enter = "document.getElementById('hide-controls').click()";
  const exit = "document.getElementById('show-controls').click()";
  const hidden = "document.getElementById('sky-only-hint').hidden";
  await openView(390, 690, 'en');
  await evaluate("localStorage.removeItem('meteor-planetarium-sky-only-hint')");
  await evaluate(enter);
  assert.equal(await evaluate(hidden), false);
  await waitFor(hidden);
  assert(await evaluate("document.getElementById('stage').classList.contains('is-sky-only')"));

  await openView(844, 390, 'zh-CN');
  await evaluate(enter);
  assert(await evaluate(hidden), 'Changing language on a new visit must not repeat the hint');

  await openView(390, 690, 'zh-CN');
  await evaluate(`void Object.defineProperty(window, 'localStorage', { configurable: true,
    get() { throw new DOMException('Storage blocked', 'SecurityError'); } });`);
  try {
    await evaluate(enter);
    assert.equal(await evaluate(hidden), false);
    await evaluate(exit);
    await evaluate(enter);
    assert(await evaluate(hidden), 'Blocked storage still allows one hint per page');
  } finally {
    await evaluate('delete window.localStorage');
    await evaluate(exit);
  }
}

export async function checkSkyBadges({ send, evaluate, waitFor, appReady }, width, height, language) {
  const badgeState = `[...document.querySelectorAll('.sky-badge:not([hidden])')].map(badge => badge.id)`;
  const constellation = 'constellation-badge';
  const light = 'light-pollution-badge';
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  assert.deepEqual(await evaluate(badgeState), []);

  await click('open-sky-controls');
  await evaluate(`document.getElementById('toggle-constellations').click();
    const range = document.getElementById('bortle-range');
    range.value = '6';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('sky-controls').close();`);
  assert.deepEqual(await evaluate(badgeState), [constellation, light]);
  assert.equal(await evaluate("document.getElementById('light-pollution-badge').textContent.trim()"), '');
  assert.equal(await evaluate("document.getElementById('light-pollution-badge').getAttribute('aria-label')"),
    language === 'en' ? 'Light pollution · Bortle 6' : '光污染 · 波特尔 6 级');
  // The entire tab bleeds to the sky edge, even when a cutout protects its icon.
  const cutouts = width > height ? [{}, {left: 59, right: 59, bottom: 21}, {left: 59}, {right: 59}] : [{}];
  try {
    for (const insets of cutouts) {
      await send('Emulation.setSafeAreaInsetsOverride', { insets });
      const geometry = await evaluate(`(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const tabs = [...document.querySelectorAll('.sky-badge')].map(badge => {
          const { top, bottom, right } = badge.getBoundingClientRect();
          const icon = badge.querySelector('svg').getBoundingClientRect();
          return { top, bottom, right, iconRight: icon.right,
            clickable: badge.contains(document.elementFromPoint(icon.x + icon.width / 2, icon.y + icon.height / 2)) };
        });
        return { tabs, indent: bounds('#sky-status').left - bounds('.identity .wordmark').left };
      })()`);
      assert(Math.abs(geometry.indent) < 0.5, 'Location must align with the wordmark, including cutouts');
      for (const tab of geometry.tabs) {
        assert(tab.top > height / 2 && tab.bottom <= height - (insets.bottom ?? 0));
        assert(Math.abs(tab.right - width) < 0.5 && tab.iconRight <= width - (insets.right ?? 0) && tab.clickable,
          JSON.stringify({ tab, insets }));
      }
    }
  } finally {
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }

  await click(constellation);
  assert(await evaluate("document.getElementById('sky-reset').open"));
  assert.equal(await evaluate("document.getElementById('confirm-sky-reset').textContent"),
    language === 'en' ? 'Turn off' : '关闭连线');
  await evaluate("document.querySelector('#sky-reset .dialog-close').click()");
  await waitFor("!document.getElementById('sky-reset').open");
  assert.deepEqual(await evaluate(badgeState), [constellation, light]);

  // Reload the full view link to exercise address restoration before resetting.
  await send('Page.reload', {});
  await waitFor(appReady);
  assert.deepEqual(await evaluate(badgeState), [constellation, light]);
  await click(light);
  const panel = await evaluate(`(() => {
    const dialog = document.getElementById('light-pollution');
    const body = dialog.querySelector('.dialog-scroll');
    const { x, y, right, bottom } = dialog.getBoundingClientRect();
    return { x, y, right, bottom, fits: body.scrollHeight <= body.clientHeight + 1 &&
      dialog.scrollWidth <= dialog.clientWidth + 1 };
  })()`);
  assert(panel.fits && panel.x >= 0 && panel.y >= 0 && panel.right <= width && panel.bottom <= height);
  assert.equal(await evaluate("document.getElementById('reset-bortle').textContent"),
    language === 'en' ? 'Reset to Bortle 1' : '恢复波特尔 1 级');
  assert.equal(await evaluate('document.activeElement.id'), 'quick-bortle-range');
  const checkLevel = async level => {
    const label = language === 'en' ? `Bortle ${level}` : `波特尔 ${level} 级`;
    const state = await evaluate(`(() => {
      const get = id => document.getElementById(id);
      const range = get('quick-bortle-range');
      return [get('light-pollution').open, range.value, get('bortle-range').value,
        range.getAttribute('aria-valuetext'), get('quick-bortle-value').value, get('bortle-value').value,
        engine.core.bortle_index, new URLSearchParams(location.hash.slice(1)).get('bortle'),
        get('reset-bortle').disabled, get('light-pollution-badge').hidden];
    })()`);
    assert.deepEqual(state, [true, String(level), String(level), label, label, label, level,
      level === 1 ? null : String(level), level === 1, level === 1]);
  };
  await checkLevel(6);
  // Passing through dark sky must not dismiss the slider or lose keyboard focus.
  for (const [key, level] of [['Home', 1], ['End', 9], ['ArrowLeft', 8]]) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key });
    await checkLevel(level);
  }
  await evaluate("document.querySelector('#light-pollution .dialog-close').click()");
  await waitFor("document.activeElement.id === 'light-pollution-badge'");
  await click(light);
  await checkLevel(8);
  await click('reset-bortle');
  await waitFor("!document.getElementById('light-pollution').open && document.activeElement.id === 'open-sky-controls'");
  assert.deepEqual(await evaluate(badgeState), [constellation]);
  assert.equal(await evaluate("document.getElementById('bortle-range').value"), '1');
  const style = "getComputedStyle(document.querySelector('.sky-badges')).display";
  await click('hide-controls');
  assert.equal(await evaluate(style), 'none');
  await click('show-controls');
  await waitFor(`${style} !== 'none'`);

  await click(constellation);
  await click('confirm-sky-reset');
  assert.deepEqual(await evaluate(badgeState), []);
  assert.equal(await evaluate("document.getElementById('toggle-constellations').getAttribute('aria-checked')"), 'false');
  assert.equal(await evaluate("document.activeElement.id"), 'open-sky-controls');
  const params = new URLSearchParams((await evaluate('location.hash')).slice(1));
  assert(!params.has('bortle') && !params.has('constellations'));
}

export async function checkObserverCache({ evaluate }) {
  // A commutative cache key used to lose both swapped coordinates and
  // simultaneous sign changes, including during map and night-window edits.
  const vectors = await evaluate(`(() => {
    const obs = engine.observer.clone();
    try {
      return [[0.8, 0.3], [0.3, 0.8], [-0.3, -0.8], [0.8, 0.3]].map(([lat, lon]) => {
        obs.latitude = lat;
        obs.longitude = lon;
        engine._observer_update(obs.v, true);
        return Array.from(engine.convertFrame(obs, 'ICRF', 'OBSERVED_GEOM', [1, 0, 0])).slice(0, 3);
      });
    } finally {
      obs.destroy();
    }
  })()`);
  const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
  assert(distance(vectors[0], vectors[1]) > 0.01);
  assert(distance(vectors[1], vectors[2]) > 0.01);
  assert(distance(vectors[0], vectors[3]) < 1e-9);
}

// Exercise both exit paths. Cancelling must release the frozen frame and
// completing must reopen the report with the two measurement phases.
export async function checkDiagnostics({ openView, evaluate, waitFor }) {
  await openView(390, 690, 'en', 'leonids-1966');
  const action = id => evaluate("document.getElementById('" + id + "').click()");
  const profiling = "document.querySelector('#stage').classList.contains('is-profiling')";
  const open = "document.getElementById('meteor-diagnostics').open";
  const report = "document.getElementById('meteor-diagnostics-report').value";
  const initial = await evaluate('engine.core.observer.yaw');
  await action('open-meteor-diagnostics');
  const live = await evaluate(report);
  assert.equal(live.split('\n', 1)[0], 'Meteor Shower Simulator · Performance report');
  assert.match(live, /Flight solver/);
  assert.match(live, /Flight rejections: \d+/);
  assert.match(live, /Mature train textures: .* MiB atlas · .* MiB cache · .* MiB total/);
  await action('start-sky-profile');
  const frozen = "document.getElementById('stel-canvas').inert && document.getElementById('radiant-marker').inert";
  await waitFor(profiling);
  assert(await evaluate(frozen));
  await action('cancel-sky-profile');
  await waitFor('!' + profiling);
  assert.equal(await evaluate('document.activeElement.id'), 'open-meteor-diagnostics');
  assert.equal(await evaluate(frozen), false);
  assert.equal(await evaluate(open), false);
  await action('open-meteor-diagnostics');
  await action('start-sky-profile');
  await waitFor(profiling);
  await waitFor("document.getElementById('sky-profile-step').textContent.includes('2/2')");
  await waitFor(open);
  assert.equal(await evaluate(profiling), false);
  const result = await evaluate(report);
  assert.match(result, /Still .*fps/);
  assert.match(result, /Panning .*fps/);
  assert.ok(Math.abs(await evaluate('engine.core.observer.yaw') - initial) < 1e-7);
  await evaluate("document.getElementById('meteor-diagnostics').close()");
}
