// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { mapReady, pickMapPoint } from './planning-helpers.mjs';

async function checkGestureSurfaces(evaluate) {
  // Include the page margins, top layer, nested controls and rows generated
  // after startup. Chrome may coalesce the first small movement of a real tap.
  const failures = await evaluate(`(() => {
    const failures = [];
    const check = (target, condition) => {
      if (!condition) failures.push(target.id || target.localName || 'document');
    };
    for (const node of document.querySelectorAll('button, a, label, summary, input, select, textarea, [role=option]')) {
      const style = getComputedStyle(node);
      check(node, style.touchAction !== 'auto');
      if (node.matches('input, select, button:not([data-touch-row])')) check(node, style.touchAction === 'none');
      if (node.matches('button[data-touch-row]')) {
        check(node, style.touchAction === 'pan-y' && node.closest('[data-touch-scroll]'));
      }
      if (node.matches('.dialog-option, .info-topic, .share-choice, .settings-switch')) {
        check(node, style.touchAction === 'pan-y');
      }
      if (node.matches('input:not([type=range],[type=radio]), select, textarea')) {
        check(node, parseFloat(style.fontSize) >= 16);
      }
    }
    for (const node of document.querySelectorAll('body *')) {
      if (!(node instanceof HTMLElement) || node.matches('input, select')) continue;
      const style = getComputedStyle(node);
      if (['auto', 'scroll'].includes(style.overflowY)) check(node, node.hasAttribute('data-touch-scroll'));
      if (!node.hasAttribute('data-touch-scroll')) continue;
      check(node, style.touchAction === 'pan-y' && style.overscrollBehavior === 'none');
    }
    function dispatch(target, type, x, y, count = 1) {
      const touches = Array.from({ length: count }, (_, identifier) =>
        new Touch({ identifier, target, clientX: x, clientY: y }));
      return !target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches }));
    }
    const targets = [document, ...document.querySelectorAll(
      'html, body, #startup-screen, #stage, #stel-canvas, dialog, .dialog-close svg, #map-search, #world-map, ' +
      '#calendar-next, #shower-options button, #radiant-picker, .sky-badge, .dialog-footer')];
    for (const target of targets) {
      const claimed = dispatch(target, 'touchstart', 100, 100);
      if (target === document || target.matches(
        'html, body, #stage, #stel-canvas, #night-time .edit-actions, .dialog-close svg, #calendar-next, .sky-badge'
      )) check(target, claimed);
      if (target.matches?.('dialog, #map-search, #world-map, #shower-options button')) check(target, !claimed);
      check(target, dispatch(target, 'touchmove', 101, 100) === claimed);
      check(target, dispatch(target, 'touchmove', 140, 101));
      dispatch(target, 'touchend', 140, 101, 0);
      check(target, !target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 30 })));
    }
    const list = document.getElementById('shower-options');
    list.scrollTop = 0;
    const row = list.querySelector('button');
    const fill = () => getComputedStyle(row).backgroundColor;
    const idle = fill();
    dispatch(row, 'touchstart', 100, 100);
    check(row, fill() !== idle);
    check(row, !dispatch(row, 'touchmove', 101, 90)); // vertical scroll
    check(row, fill() === idle);
    check(row, dispatch(row, 'touchmove', 140, 88)); // turns sideways
    dispatch(row, 'touchcancel', 140, 88, 0);
    check(row, dispatch(row, 'touchstart', 100, 100, 2));
    check(row, dispatch(row, 'touchmove', 115, 85, 2));
    dispatch(row, 'touchend', 115, 85, 0);
    // A valid release point alone can't revive an invalidated press.
    const button = document.querySelector('#shower-groups button');
    const { x, y, width, height } = button.getBoundingClientRect();
    const finger = new Touch({ identifier: 0, target: button, clientX: x + width / 2, clientY: y + height / 2 });
    let activations = 0;
    const count = () => activations++;
    button.addEventListener('click', count);
    const send = (type, cancelable = true) => button.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable, touches: type === 'touchstart' ? [finger] : [], changedTouches: [finger],
    }));
    send('touchstart', false);
    send('touchend');
    send('touchstart');
    check(button, button.hasAttribute('data-pressed'));
    send('touchcancel');
    check(button, !button.hasAttribute('data-pressed'));
    send('touchend');
    send('touchstart');
    dispatch(button, 'touchstart', finger.clientX, finger.clientY, 2);
    check(button, !button.hasAttribute('data-pressed'));
    send('touchend');
    send('touchstart');
    button.disabled = true;
    send('touchend');
    send('touchstart');
    check(button, !button.hasAttribute('data-pressed'));
    send('touchend');
    button.disabled = false;
    check(button, activations === 0);
    send('touchstart');
    send('touchend');
    check(button, activations === 1);
    button.removeEventListener('click', count);
    for (const type of ['gesturestart', 'gesturechange']) {
      check(list, !list.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })));
    }
    for (const id of ['calendar-previous', 'calendar-next', 'map-search', 'info-overview', 'info-content']) {
      const node = document.getElementById(id);
      const allowed = node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      check(node, allowed === !node.matches('button'));
    }
    return failures;
  })()`);
  assert.deepEqual(failures, [], 'Unprotected gesture surfaces or undersized fields');
}

export async function checkTouchTargets({ send, evaluate, waitFor, openView }, width, height, language = 'en') {
  await openView(width, height, language, 'leonids-2001');
  const landscape = width > height;
  const insets = landscape ? { left: 59, right: 59, bottom: 21 } : { top: 24, bottom: 20 };
  await send('Emulation.setSafeAreaInsetsOverride', { insets });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  try {
    await waitFor("document.getElementById('startup-screen').hidden");
    const openers = ['open-sky-controls', 'open-share', 'open-info', 'open-showers',
      'open-peak-map', 'open-night-time', 'open-shower-editor', 'open-meteor-diagnostics',
      'constellation-badge', 'light-pollution-badge'];
    async function tap(selector, corner = false) {
      const point = await evaluate(`(() => {
        const control = document.querySelector(${JSON.stringify(selector)});
        const target = ${corner} ? control : control.querySelector('svg') ?? control;
        const { left, top, right, width, height } = target.getBoundingClientRect();
        const x = ${corner} ? right - 2 : left + width / 2;
        const y = ${corner} ? top + 2 : top + height / 2;
        return { x, y, button: control.matches('button'), hitsTarget: control.contains(document.elementFromPoint(x, y)) };
      })()`);
      assert(point.hitsTarget, selector);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x - 1, y: point.y - 1 }] });
      const pressed = await evaluate(`document.querySelector(${JSON.stringify(selector)}).hasAttribute('data-pressed')`);
      assert.equal(pressed, point.button, selector);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert(await evaluate("!document.querySelector('[data-pressed]')"), selector + ' stayed pressed');
    }
    // No warm-up on the sky. The first drag must be claimed on contact,
    // and dragging back onto the opener must not turn it into a tap.
    const origin = await evaluate(`(() => {
      const button = document.getElementById('open-showers');
      const { x, y, width, height } = button.getBoundingClientRect();
      document.addEventListener('touchstart', event => {
        window.firstTouchBlocked = button.contains(event.target) && event.defaultPrevented;
      }, { once: true });
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [origin] });
    for (const dx of [46, 0]) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...origin, x: origin.x + dx }] });
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert(await evaluate("window.firstTouchBlocked && !document.getElementById('shower-menu').open"));
    for (const opener of openers) {
      const id = await evaluate(`document.getElementById('${opener}').getAttribute('aria-controls')`);
      const closer = '#' + id + ' :is(.dialog-close, .edit-cancel)';
      await tap('#' + opener);
      await waitFor(`document.getElementById(document.getElementById('${opener}').getAttribute('aria-controls')).open`);
      if (opener === 'open-info') await waitFor("!document.getElementById('info-index').hidden");
      if (opener === 'open-showers') await checkGestureSurfaces(evaluate);
      if (opener === 'open-peak-map') {
        await waitFor(mapReady);
        assert(await evaluate("!document.querySelector('#peak-map .edit-done').disabled"));
        await pickMapPoint(evaluate, 0.5, 0.98);
        assert(await evaluate("!document.querySelector('#peak-map .edit-done').disabled"));
      }
      if (opener === 'open-sky-controls') {
        await evaluate(`document.getElementById('toggle-constellations').click();
          const range = document.getElementById('bortle-range');
          range.value = 5;
          range.dispatchEvent(new Event('input'));`);
      }
      await tap(closer, true);
      await waitFor(`!document.querySelector(${JSON.stringify(closer)}).closest('dialog').open`);
      await waitFor(`document.activeElement.id === '${opener}' && document.activeElement.ariaExpanded === 'false'`);
    }

    assert(await evaluate(`!document.getElementById('constellation-badge').hidden
      && !document.getElementById('light-pollution-badge').hidden
      && document.getElementById('bortle-range').value === '5'`));

    await evaluate("localStorage.removeItem('meteor-planetarium-sky-only-hint')");
    await tap('#hide-controls');
    const skyOnly = "document.getElementById('stage').classList.contains('is-sky-only')";
    assert(await evaluate(skyOnly));
    const hint = "document.getElementById('sky-only-hint')";
    assert.equal(await evaluate(hint + '.innerText'), language === 'en' ? 'Tap the sky to show controls' : '轻点天空显示控件');
    assert(await evaluate(`(() => {
      const box = ${hint}.getBoundingClientRect();
      return box.left > 0 && box.right < innerWidth && box.bottom < innerHeight &&
        document.elementFromPoint(innerWidth / 2, box.top + box.height / 2).id === 'stel-canvas';
    })()`));
    const center = { x: width / 2, y: height / 2 };
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [center] });
    assert(await evaluate(hint + '.hidden'), 'The hint should disappear on first contact');
    for (const dx of [45, 0]) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...center, x: center.x + dx }] });
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert(await evaluate(skyOnly), 'Dragging back to the starting point must keep controls hidden');
    await tap('#stel-canvas');
    assert.equal(await evaluate(skyOnly), false);
    assert.equal(await evaluate('document.activeElement.id'), 'hide-controls');
    await tap('#hide-controls');
    assert(await evaluate(hint + '.hidden'), 'The hint should only appear once');
    await tap('#stel-canvas');

    // Exercise both versions of the same stepper with native taps. A
    // double-tap workaround must never swallow or duplicate a calendar step.
    const custom = 'custom&utc=2026-12-16T16%3A00%3A00.000Z&radiant-ra=110&radiant-dec=25'
      + '&az=60&alt=40&fov=94&lat=26.5&lon=128&elevation=0&zhr=4321&r=2.5&speed=23';
    for (const preset of ['perseids&year=2026', custom]) {
      await openView(width, height, language, preset);
      await evaluate('Date.now = () => Date.UTC(2027, 0, 15)');
      await waitFor("document.getElementById('startup-screen').hidden");
      await tap('#open-night-time');
      await waitFor("document.querySelector('#night-time[open] #night-calendar:not([hidden])')");
      const value = () => evaluate(preset === custom ? "document.getElementById('night-date').valueAsNumber / 86400000"
        : "Number(document.getElementById('shower-year').value)");
      const start = await value();
      await evaluate(`window.calendarClicks = [];
        document.getElementById('night-calendar').addEventListener('click', event => {
          if (event.target.closest('button')) calendarClicks.push([event.detail, event.pointerType]);
        });`);
      for (const direction of ['next', 'previous']) {
        for (let i = 0; i < 5; i++) await tap('#calendar-' + direction);
        assert.equal(await value(), start + (direction === 'next' ? 5 : 0));
        assert.deepEqual(await evaluate('window.calendarClicks'), Array(direction === 'next' ? 5 : 10).fill([1, 'touch']));
        assert.equal(await evaluate('visualViewport.scale'), 1);
      }
      if (preset !== custom) {
        await tap('#calendar-upcoming');
        assert.equal(await value(), 2027);
        assert(await evaluate("document.getElementById('calendar-upcoming').inert"));
        assert.equal(await evaluate('visualViewport.scale'), 1);
      }
    }
  } finally {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
}

export async function checkSkyPinch({ send, evaluate, waitFor }, width, height) {
  // Stay clear of the diagnostics button above the dock in short landscape.
  const y = height * 0.39;
  const touch = (type, radius) => send('Input.dispatchTouchEvent', {
    type, touchPoints: radius ? [-1, 1].map((side, id) => ({ id, x: width / 2 + side * radius, y })) : [],
  });
  const initial = await evaluate('engine.core.fov');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  try {
    for (const [from, to] of [[34, 84], [84, 34]]) {
      await touch('touchStart', from);
      for (let step = 1; step <= 8; step++) {
        await touch('touchMove', from + (to - from) * step / 8);
      }
      await touch('touchEnd');
      await waitFor(to > from ? `engine.core.fov < ${initial * 0.75}` : `Math.abs(engine.core.fov - ${initial}) < 0.01`);
      assert.equal(await evaluate('visualViewport.scale'), 1, 'Pinching the sky must leave page scale unchanged');
    }
  } finally {
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
}

export async function checkTouchNavigation({ send, evaluate, waitFor }) {
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const touch = (type, touchPoints = []) => send('Input.dispatchTouchEvent', { type, touchPoints });
  const bounds = selector => evaluate(`(() => {
    const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x, y, width, height };
  })()`);
  async function tap(x, y) {
    await touch('touchStart', [{ x, y }]);
    await touch('touchEnd');
  }
  async function swipe(x, y, dx, dy) {
    await touch('touchStart', [{ x, y }]);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', [{ x: x + dx * i / 8, y: y + dy * i / 8 }]);
      await delay(25);
    }
    await touch('touchEnd');
    await delay(180);
  }

  const trigger = await bounds('#open-sky-controls');
  await tap(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2);
  await waitFor("document.querySelector('#sky-controls').open");
  assert.deepEqual(await evaluate(`[
    document.activeElement.id,
    getComputedStyle(document.activeElement).outlineStyle,
    getComputedStyle(document.documentElement).overscrollBehavior,
  ]`), ['sky-menu-title', 'none', 'none']);
  await evaluate(`window.backdropMoveBlocked = false;
    document.addEventListener('touchmove', event => {
      if (event.target.id === 'sky-controls' && event.defaultPrevented) backdropMoveBlocked = true;
    });`);
  await waitFor(`Math.abs(Number(new URLSearchParams(location.hash.slice(1)).get('alt')) -
    engine.core.observer.pitch * 180 / Math.PI) < 0.00001`);
  const range = await bounds('#bortle-range');
  await swipe(range.x + 12, range.y + range.height / 2, range.width - 24, 0);
  assert.equal(await evaluate("document.getElementById('bortle-range').value"), '9');
  const url = await evaluate('location.href');
  await swipe(20, 250, 130, 3);
  await swipe(30, 220, 0, 150);
  assert(await evaluate('backdropMoveBlocked'));
  assert.equal(await evaluate('location.href'), url);
  assert.equal(await evaluate('document.scrollingElement.scrollTop'), 0);
  await tap(30, 340);
  await waitFor("!document.querySelector('#sky-controls').open");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#open-sky-controls')).outlineStyle"), 'none');

  const badge = await bounds('#light-pollution-badge');
  await tap(badge.x + badge.width / 2, badge.y + badge.height / 2);
  await waitFor("document.getElementById('light-pollution').open");
  const quick = await bounds('#quick-bortle-range');
  await swipe(quick.x + quick.width - 10, quick.y + quick.height / 2, 10 - quick.width / 2, 0);
  assert.equal(await evaluate("document.getElementById('bortle-range').value"), '5');
  await tap(25, 120);
  await waitFor("!document.getElementById('light-pollution').open");
  assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('bortle')"), '5');

  await evaluate("document.querySelector('#open-showers').click()");
  const list = await bounds('#shower-options');
  for (const i of [3, 2, 1]) {
    const shortcut = '#shower-groups button:nth-child(' + i + ')';
    const rect = await bounds(shortcut);
    await tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await waitFor(`document.querySelector('${shortcut}').hasAttribute('aria-current')`);
    assert.equal(await evaluate("document.activeElement.closest('#shower-options') !== null"), false,
      'Tapping a shortcut should not move keyboard focus into its section');
    assert.deepEqual(await bounds('#shower-options'), list);
  }
  assert.equal(await evaluate("document.querySelector('#shower-options').scrollTop"), 0);
  await swipe(list.x + list.width / 2, list.y + list.height - 25, 0, -120);
  await waitFor("document.querySelector('#shower-groups button:nth-child(2)').hasAttribute('aria-current')");
  await evaluate("document.querySelector('#shower-options').scrollTop = 0");
  await swipe(list.x + list.width / 2, list.y + 25, 0, 110);
  assert.equal(await evaluate("document.querySelector('#shower-options').scrollTop"), 0);
  await evaluate("document.querySelector('#shower-menu').close()");

  await evaluate("document.querySelector('#open-night-time').click()");
  const slider = await bounds('#night-range');
  const time = await evaluate("document.querySelector('#night-range').value");
  await swipe(slider.x + 30, slider.y + slider.height / 2, slider.width - 70, 0);
  assert.notEqual(await evaluate("document.querySelector('#night-range').value"), time);
  await evaluate("document.querySelector('#night-time').close()");
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
}
