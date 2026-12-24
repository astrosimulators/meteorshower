// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {
  checkDialog, checkLabelReferences, checkLargeText, checkMainControls, checkPopupStability,
  checkPresetPanels, checkSafeAreaLayout, checkShowerList,
} from './layout.mjs';
import { checkOverlappingPeakMap } from './peak-map.mjs';
import { checkSkyBadges } from './sky.mjs';
import { checkSkyPinch } from './touch.mjs';

async function checkSkyHeader(session) {
  const { send, evaluate, openView } = session;
  await openView(300, 550, 'en', 'leonids-2001');
  await session.waitFor("document.getElementById('startup-screen').hidden");
  const check = async (width, height, expectedMark) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    const layout = await evaluate(`(() => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const title = document.querySelector('.identity .wordmark');
      const mark = title.getBoundingClientRect();
      const artwork = [...document.querySelectorAll('.identity svg')]
        .filter(svg => svg.checkVisibility({ visibilityProperty: true }) && svg.getBBox().width > 0)
        .map(svg => svg.querySelector('use').getAttribute('href'));
      const logo = bounds('.brand-mark');
      const toolbar = bounds('.icon-strip');
      const buttons = [...document.querySelectorAll('.icon-strip button')];
      const targets = buttons.map(button => button.getBoundingClientRect());
      const [settings, share, info] = targets;
      const site = bounds('#sky-status');
      const date = bounds('#sky-clock-date');
      const time = bounds('#sky-clock-time');
      return {
        artwork,
        named: [title.textContent, document.getElementById('startup-title').textContent,
          document.querySelector('meta[name="apple-mobile-web-app-title"]').content].every(name => name.trim() === document.title),
        size: settings.width,
        gap: share.left - settings.right,
        evenSpacing: Math.abs((share.left - settings.right) - (info.left - share.right)) < 0.1,
        rounded: buttons.every(button => parseFloat(getComputedStyle(button).borderRadius) > 0),
        centeredTargets: targets.every((target, i) => {
          const icon = buttons[i].querySelector('svg').getBoundingClientRect();
          return Math.abs(target.width - settings.width) < 0.1 && Math.abs(target.width - target.height) < 0.1 &&
            Math.abs(icon.left + icon.right - target.left - target.right) < 0.2 &&
            Math.abs(icon.top + icon.bottom - target.top - target.bottom) < 0.2 &&
            icon.width < target.width && icon.height < target.height && (!i || target.left >= targets[i - 1].right);
        }),
        aligned: [mark, ...targets].every(box => Math.abs(box.top + box.bottom - logo.top - logo.bottom) < 0.2) &&
          site.top >= Math.max(logo.bottom, mark.bottom, toolbar.bottom) && Math.abs(site.left - mark.left) < 1 &&
          (innerHeight >= innerWidth
            ? Math.abs(date.left - mark.left) < 1 && date.top > site.bottom
            : date.left > site.right && date.top < site.bottom),
        fits: mark.width >= 90 && mark.height >= 12 && mark.left > logo.right && mark.right < toolbar.left &&
          site.left >= logo.left && time.right <= toolbar.right &&
          date.top < time.bottom && time.top < date.bottom,
      };
    })()`);
    assert.deepEqual(layout.artwork, ['#brand-icon', expectedMark]);
    assert(layout.named && layout.fits && layout.aligned && layout.evenSpacing && layout.centeredTargets && layout.rounded,
      JSON.stringify({ width, height, ...layout }));
    return layout;
  };
  const narrowEnglish = await check(300, 550, '#wordmark-en-compact');
  await check(320, 568, '#wordmark-en-compact');
  await check(600, 300, '#wordmark-en');
  await check(430, 745, '#wordmark-en');
  await evaluate(`document.getElementById('open-sky-controls').click();
    document.querySelector('[data-language="zh-CN"]').click();
    document.getElementById('sky-controls').close();`);
  assert.equal(await evaluate('document.title'), '流星雨模拟器');
  let lastGap = 0;
  for (const [width, height, expected] of [[300, 550, 36], [320, 568, 38], [340, 580, 40],
    [390, 690, 44], [430, 745, 48], [844, 390, 48]]) {
    const { size, gap } = await check(width, height, '#wordmark-zh');
    assert(Math.abs(size - expected) < 0.5 && gap >= lastGap, JSON.stringify({ width, size, gap }));
    if (width === 300) assert.equal(size, narrowEnglish.size);
    lastGap = gap;
  }
  await evaluate("document.documentElement.style.fontSize = '20px'");
  const enlarged = await check(300, 550, '#wordmark-zh');
  assert(enlarged.size > narrowEnglish.size);
  await check(844, 390, '#wordmark-zh');
  await check(768, 1024, '#wordmark-zh');
  await evaluate("document.documentElement.style.removeProperty('font-size')");
  // A tab icon may be fetched by the browser. Header images and CSS must stay local.
  const downloads = await evaluate(`performance.getEntriesByType('resource')
    .filter(entry => new URL(entry.name).pathname.includes('/icons/') && ['css', 'img'].includes(entry.initiatorType))
    .map(entry => entry.name)`);
  assert.deepEqual(downloads, [], 'Resizing and switching languages must reuse the inline artwork');
}

async function checkMinimumViewport({ send, evaluate }, width, height) {
  const measure = `(() => {
    const stage = document.getElementById('stage');
    const { width, height } = stage.getBoundingClientRect();
    const canvas = document.getElementById('stel-canvas');
    return [width, height, canvas.clientWidth, canvas.clientHeight];
  })()`;
  for (const [screenWidth, screenHeight] of [[width, height], [width - 10, height - 10]]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: screenWidth, height: screenHeight, deviceScaleFactor: 2, mobile: true,
    });
    assert.deepEqual(await evaluate(measure), [width, height, width, height]);
  }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
}

async function checkAspectRatio({ send, evaluate, waitFor, openView }) {
  for (const [width, height] of [[1300, 480], [320, 920], [900, 450], [450, 900]]) {
    await openView(width, height, 'en', 'leonids-2001');
    const frame = await evaluate(`(() => {
      const { x, y, width, height } = document.getElementById('stage').getBoundingClientRect();
      const canvas = document.getElementById('stel-canvas').getBoundingClientRect();
      return [x, y, width, height, canvas.width, canvas.height, getComputedStyle(document.body).backgroundColor];
    })()`);
    const expectedWidth = Math.min(width, Math.max(2 * height, 600));
    const expectedHeight = Math.min(height, Math.max(2 * width, 600));
    assert.deepEqual(frame, [(width - expectedWidth) / 2, (height - expectedHeight) / 2,
      expectedWidth, expectedHeight, expectedWidth, expectedHeight, 'rgb(0, 0, 0)']);
    if (frame[0] || frame[1]) {
      await waitFor("document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.id === 'stel-canvas'");
      await evaluate(`window.panEvents = [];
        const onMouse = engine._core_on_mouse;
        engine._core_on_mouse = (id, state, x, y, button) => {
          panEvents.push([state, x, y]);
          onMouse(id, state, x, y, button);
        };`);
      const x = width / 2;
      const y = height / 2;
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 15, y: y - 11, buttons: 1 });
      await waitFor('panEvents.some(([state]) => state === -1)');
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 15, y: y - 11, button: 'left', clickCount: 1 });
      const [cx, cy] = [expectedWidth / 2, expectedHeight / 2];
      assert.deepEqual(await evaluate('panEvents'), [[1, cx, cy], [-1, cx + 15, cy - 11], [0, cx + 15, cy - 11]]);
    }
    for (const id of ['open-peak-map', 'open-shower-editor', 'open-showers', 'open-sky-controls', 'open-share', 'open-info']) {
      const fits = await evaluate(`(() => {
        const trigger = document.getElementById('${id}');
        trigger.click();
        const panel = document.getElementById(trigger.getAttribute('aria-controls'));
        const bounds = panel.getBoundingClientRect();
        const stage = document.getElementById('stage').getBoundingClientRect();
        const centered = !panel.classList.contains('dialog') ||
          Math.abs((bounds.left + bounds.right) - (stage.left + stage.right)) < 1;
        const fits = panel.open && centered && bounds.left >= stage.left && bounds.right <= stage.right &&
          bounds.top >= stage.top && bounds.bottom <= stage.bottom;
        panel.close();
        return fits;
      })()`);
      assert(fits, `${id} must fit inside the ${width} × ${height} viewer frame`);
    }
    // A rejected fullscreen request would leave the frame unchanged too.
    // Assert that even a browser offering the API never receives a request.
    await evaluate(`window.fullscreenCalls = [];
      Element.prototype.requestFullscreen = async () => { fullscreenCalls.push('enter'); };
      document.exitFullscreen = async () => { fullscreenCalls.push('exit'); };
      document.getElementById('hide-controls').click();`);
    const skyOnlyFrame = await evaluate(`(() => {
      if (document.activeElement.id !== 'stel-canvas') return null;
      const { x, y, width, height } = document.getElementById('stage').getBoundingClientRect();
      return [x, y, width, height];
    })()`);
    assert.deepEqual(skyOnlyFrame, frame.slice(0, 4));
    await waitFor(`[...document.querySelectorAll('.stage-header, .stage-bottom, .sky-badges, #radiant-marker')]
      .every(node => !node.getClientRects().length)`);
    if (width > height) {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: width / 2, y: height / 2, button: 'left', clickCount: 1 });
      }
    } else {
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      }
    }
    assert.equal(await evaluate('document.activeElement.id'), 'hide-controls');
    assert.deepEqual(await evaluate('fullscreenCalls'), []);
  }
  console.log('The 2:1 crop, black bars, capped canvas, panning, dialogs, and sky-only mode passed in both orientations');
}

async function checkFluidStyles({ evaluate, openView }) {
  assert.deepEqual(await evaluate(`(() => {
    const root = getComputedStyle(document.documentElement);
    return [root.fontSize, root.textSizeAdjust || root.webkitTextSizeAdjust];
  })()`), ['16px', '100%']);
  const measure = () => evaluate(`(() => {
    const panel = document.getElementById('sky-controls');
    const header = panel.querySelector('.dialog-header');
    return [
      panel.getBoundingClientRect().width,
      parseFloat(getComputedStyle(header).paddingInlineStart),
      parseFloat(getComputedStyle(header.querySelector('h2')).fontSize),
      document.getElementById('hide-controls').getBoundingClientRect().width,
    ];
  })()`);
  const sizes = [];
  for (const [width, height] of [[600, 300], [744, 360], [920, 396]]) {
    await openView(width, height, 'en');
    await evaluate("document.getElementById('open-sky-controls').click()");
    sizes.push(await measure());
    await evaluate("document.getElementById('sky-controls').close()");
  }
  assert(sizes[0].every((value, i) => sizes[2][i] >= sizes[1][i] && sizes[2][i] > value),
    JSON.stringify(sizes));
  await openView(1024, 768, 'en');
  await evaluate("document.getElementById('open-sky-controls').click()");
  const normal = await measure();
  await evaluate("document.documentElement.style.fontSize = '20px'");
  const larger = await measure();
  assert(larger[1] > normal[1] && larger[2] > normal[2] && larger[3] > normal[3],
    JSON.stringify({ normal, larger }));
  assert(await evaluate(`(() => {
    const panel = document.getElementById('sky-controls');
    const { left, top, right, bottom } = panel.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
      panel.scrollWidth <= panel.clientWidth + 1;
  })()`));
  await evaluate("document.documentElement.style.removeProperty('font-size'); document.getElementById('sky-controls').close()");
  console.log('Fluid spacing and type between compact landscape sizes and at 125% root text size passed');
}

// Resizing the same document exercises both directions of each breakpoint.
// The editor and settings change columns together, separately from text input.
async function checkLandscapeModes({ openView, send, evaluate }) {
  for (const language of ['en', 'zh-CN']) {
    await openView(900, 561, language, 'leonids-2034-nov19');
    for (const height of [561, 560, 449, 448, 449, 561]) {
      await send('Emulation.setDeviceMetricsOverride', { width: 900, height, deviceScaleFactor: 2, mobile: true });
      const layout = await evaluate(`(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const open = id => document.getElementById('open-' + id).click();
        const close = () => document.querySelector('dialog[open]').close();
        open('sky-controls');
        const columns = box('.settings-switch').right <= box('.settings-landscapes').left;
        close();
        open('shower-editor');
        const inline = box('.shower-field-label').right <= box('.shower-field-range').left;
        const number = box('#zhr').width > 0;
        const readout = box('#zhr-readout').width > 0;
        close();
        open('peak-map');
        const search = box('#map-search').width > 0;
        const actionsFit = box('#peak-map .edit-done').bottom <= box('#peak-map').bottom;
        close();
        return { columns, inline, number, readout, search, actionsFit };
      })()`);
      const compact = height <= 560;
      const short = height <= 448;
      assert.deepEqual(layout, { columns: compact, inline: compact, number: !short, readout: short, search: !short, actionsFit: true },
        language + ' landscape at ' + height);
    }
  }
}

async function checkShowerDock(session, language) {
  const { send, evaluate, openView } = session;
  // Test the in-view estimate with and without a reset action.
  for (const shower of [
    'draconids-2098&utc=2098-10-05T04%3A19%3A00.000Z&zhr=200000&r=3.8889',
    'custom&utc=2026-12-16T16%3A00%3A00.000Z&radiant-ra=110&radiant-dec=25&zhr=188888&r=3.8889&speed=22.8889',
  ]) {
    await openView(300, 550, language, shower + '&az=60&alt=40&fov=94&lat=26.5&lon=128&elevation=0');
    const custom = shower.startsWith('custom&');
    await session.waitFor("document.getElementById('active-shower-metrics').textContent.length > 0");
    const estimate = await evaluate("document.getElementById('active-shower-metrics').textContent");
    assert.match(estimate, language === 'en' ? /meteor|Radiant/ : /颗|辐射点/);
    assert.equal(await evaluate("document.getElementById('reset-preset').hidden"), custom);
    for (const [width, height] of [[300, 550], [320, 568], [356, 600], [375, 650], [430, 745], [600, 300], [568, 320], [300, 550]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
      await checkMainControls(session, width, height);
    }
    if (!custom) {
      await evaluate("document.getElementById('reset-preset').click()");
      assert(await evaluate("document.getElementById('reset-preset').hidden"));
      await checkMainControls(session, 300, 550);
    }
  }
}

export async function checkViewports(session) {
  const { send, evaluate, openView } = session;
  const dialogButtons = ['open-sky-controls', 'open-share', 'open-info', 'open-showers',
    'open-peak-map', 'open-night-time', 'open-shower-editor', 'open-meteor-diagnostics'];
  for (const [width, height, language] of [[300, 550, 'en'], [300, 550, 'zh-CN'], [600, 300, 'en'], [600, 300, 'zh-CN'],
    [320, 568, 'en'], [390, 690, 'zh-CN'], [600, 344, 'zh-CN'], [667, 375, 'en'], [744, 360, 'zh-CN'],
    [932, 430, 'en'], [539, 550, 'zh-CN'], [820, 561, 'zh-CN'], [768, 1024, 'zh-CN'],
    [1024, 768, 'en'], [1440, 900, 'zh-CN']]) {
    await openView(width, height, language);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.icon-strip button')]
      .filter(button => button.getClientRects().length).map(button => button.id)`),
      ['open-sky-controls', 'open-share', 'open-info']);
    await checkMainControls(session, width, height);
    await checkLabelReferences(session);
    await checkPopupStability(session);
    await checkShowerList(session);
    const { style, toolbarTop } = await checkDialog(session, dialogButtons[0], width, height);
    for (const button of dialogButtons.slice(1)) {
      const layout = await checkDialog(session, button, width, height);
      assert.deepEqual(layout.style, style, button);
      if (layout.toolbarTop !== null) assert.equal(layout.toolbarTop, toolbarTop, button);
    }
    if ((width === 300 && height === 550) || (width === 600 && height === 300)) {
      await evaluate(`localStorage.removeItem('meteor-planetarium-sky-only-hint');
        document.getElementById('hide-controls').click();`);
      assert.equal(await evaluate("document.getElementById('sky-only-hint').innerText"),
        language === 'en' ? 'Click the sky or press Esc to show controls' : '点击天空或按 Esc 显示控件');
      await checkSkyPinch(session, width, height);
      assert(await evaluate("document.getElementById('sky-only-hint').hidden"));
      assert(await evaluate("document.getElementById('stage').classList.contains('is-sky-only')"));
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      }
      assert.equal(await evaluate('document.activeElement.id'), 'show-controls');
      assert.equal(await evaluate('getComputedStyle(document.activeElement).clipPath'), 'none');
      await evaluate('document.activeElement.click()');
      assert.equal(await evaluate('document.activeElement.id'), 'hide-controls');
      await checkMinimumViewport(session, width, height);
      await checkSkyBadges(session, width, height, language);
      await checkOverlappingPeakMap(session, width, height, language);
      await checkSafeAreaLayout(session, width, height, language);
      await checkLargeText(session, width, height, dialogButtons);
      await checkPresetPanels(session, width, height);
    }
    console.log(`Layout ${width} × ${height} · ${language} passed`);
  }
  for (const language of ['en', 'zh-CN']) await checkShowerDock(session, language);
  await checkLandscapeModes(session);
  await checkSkyHeader(session);
  await checkFluidStyles(session);
  await checkAspectRatio(session);
  for (const [width, height, language] of [[320, 480, 'en'], [320, 480, 'zh-CN'], [568, 320, 'en'], [568, 320, 'zh-CN']]) {
    await openView(width, height, language);
    await checkDialog(session, 'open-shower-editor', width, height);
    console.log(`Shower editor fits without scrolling at ${width} × ${height} · ${language}`);
  }
  // First height at which number fields return. Reserve the phone's home indicator.
  await send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 59, right: 59, bottom: 34 } });
  try {
    for (const language of ['en', 'zh-CN']) {
      await openView(932, 449, language, 'leonids-2034-nov19');
      await checkDialog(session, 'open-shower-editor', 932, 449);
    }
  } finally {
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
}
