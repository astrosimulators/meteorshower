// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { mapReady, pickMapPoint } from './planning-helpers.mjs';

export async function checkKeyboardLayouts({ evaluate, waitFor, openView }, width, height, language) {
  await openView(width, height, language, 'leonids-2001');
  await evaluate(`window.mockViewport = { hiddenSpace: 0, top: 0 };
    Object.defineProperties(visualViewport, {
      height: { configurable: true, get: () => innerHeight - mockViewport.hiddenSpace - mockViewport.top },
      offsetTop: { configurable: true, get: () => mockViewport.top },
    });
    window.setKeyboard = (visible, top = 0) => {
      mockViewport = { hiddenSpace: innerHeight - visible - top, top };
      visualViewport.dispatchEvent(new Event('resize'));
    };`);
  const keyboardHeight = width > height ? 116 : 240;
  try {
    const verifyField = (id, dialogId) => evaluate(`(() => {
      const field = document.getElementById('${id}');
      const panel = document.getElementById('${dialogId}');
      const input = field.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const scroll = field.closest('[data-touch-scroll]').getBoundingClientRect();
      const action = panel.querySelector('.edit-cancel').getBoundingClientRect();
      return document.activeElement === field && bounds.top >= visualViewport.offsetTop - 1 &&
        bounds.bottom <= visualViewport.offsetTop + visualViewport.height + 1 &&
        input.top >= scroll.top - 1 && input.bottom <= scroll.bottom + 1 &&
        action.width > 0 && action.top >= bounds.top && action.bottom <= bounds.bottom &&
        input.left >= scroll.left && input.right <= scroll.right;
    })()`);
    await evaluate("document.getElementById('open-shower-editor').click()");
    for (const [i, id] of ['zhr', 'population'].entries()) {
      await evaluate(`document.getElementById('${id}').focus(); setKeyboard(${keyboardHeight}, ${i ? 12 : 0});`);
      await waitFor("document.getElementById('stage').hasAttribute('data-keyboard-open')");
      await delay(100);
      assert(await verifyField(id, 'shower-editor'), id);
    }
    await evaluate("document.querySelector('#shower-editor .edit-done').click()");
    await waitFor("!document.getElementById('shower-editor').open");
    await evaluate("setKeyboard(innerHeight)");
    await waitFor("!document.getElementById('stage').hasAttribute('data-keyboard-open')");
    await evaluate(`document.getElementById('open-peak-map').click();
      document.getElementById('map-search').focus();
      setKeyboard(${keyboardHeight});`);
    await waitFor("document.getElementById('stage').hasAttribute('data-keyboard-open')");
    assert(await verifyField('map-search', 'peak-map'));
    assert(await evaluate(`getComputedStyle(document.querySelector('.map-body')).overflowY === 'auto' &&
      getComputedStyle(document.querySelector('.map-search-popup')).position === 'static' &&
      !document.querySelector('.world-map').getClientRects().length`));
    // Wrapping between the last and first result must clear the sticky search
    // field. Changing the query should start from the top of the new list.
    for (const query of ['a', 'H', 's', 'Tokyo']) {
      await evaluate(`(() => {
        const input = document.getElementById('map-search');
        input.value = '${query}';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await waitFor("document.querySelector('#map-search-results [role=option]')");
      if (query === 'H') {
        // A long localized region must move below the city before squeezing its name.
        const result = await evaluate(`(() => {
          const city = [...document.querySelectorAll('#map-search-results span')]
            .find(node => node.textContent === '${language === 'en' ? 'Hong Kong' : '香港'}');
          if (!city) return false;
          const text = document.createRange();
          text.selectNodeContents(city);
          const row = city.parentElement;
          const name = city.getBoundingClientRect();
          const area = city.nextElementSibling.getBoundingClientRect();
          return name.width > 0 && text.getClientRects().length === 1 &&
            row.scrollWidth <= row.clientWidth && (area.top >= name.bottom || area.left >= name.right);
        })()`);
        assert(result, 'Long region crowded out the city name');
      }
      assert(await evaluate(`(() => {
        const list = document.getElementById('map-search-results');
        const visible = option => {
          const result = option.getBoundingClientRect();
          const top = document.querySelector('.map-search-field').getBoundingClientRect().bottom;
          const bottom = document.querySelector('.map-search').getBoundingClientRect().bottom;
          return result.height > 24 && result.top >= top - 1 && result.bottom <= bottom + 1;
        };
        if (!visible(list.firstElementChild)) return false;
        for (const key of ['ArrowUp', 'ArrowDown', 'ArrowUp']) {
          document.getElementById('map-search').dispatchEvent(new KeyboardEvent('keydown', { key }));
          const selected = key === 'ArrowUp' ? list.lastElementChild : list.firstElementChild;
          if (!selected.matches('[aria-selected=true]') || !visible(selected)) return false;
        }
        return true;
      })()`), 'City search result hidden by keyboard or search field: ' + query);
    }
    await evaluate("document.querySelector('#map-search-results [role=option]').click(); setKeyboard(innerHeight);");
    await waitFor("!document.getElementById('stage').hasAttribute('data-keyboard-open') && !document.getElementById('map-target-pin').hidden");
    assert(await evaluate("!document.querySelector('#peak-map .edit-done').disabled && document.querySelector('.world-map').getBoundingClientRect().height > 80"));
    assert(await evaluate("document.activeElement.matches('#peak-map .edit-done')"));
    await evaluate("document.getElementById('peak-map').close()");
  } finally {
    await evaluate("delete visualViewport.height; delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('resize'))");
  }
}

export async function checkShortLandscapeRotation({ send, evaluate, waitFor, openView }, language) {
  const portrait = [390, 690];
  const compact = [844, 360];
  const tall = [932, 500];
  const boundary = [932, 448];
  const compactLayout = "document.getElementById('stage').hasAttribute('data-short-landscape')";
  const layout = ([width, height]) => send('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 2, mobile: true });
  const fit = async ([width, height], expected) => {
    await layout([width, height]);
    await waitFor(`innerWidth === ${width} && innerHeight === ${height} && ${compactLayout} === ${expected}`);
    assert.deepEqual(await evaluate(`(() => {
      const dialog = document.querySelector('dialog[open]');
      const { top, right, bottom, left } = dialog.getBoundingClientRect();
      const fields = [...dialog.querySelectorAll('[data-compact-focus]:not([hidden] *)')];
      const detail = dialog.querySelector('.dialog-scroll, .map-body');
      return [
        top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight,
        fields.every(input => input.disabled === ${expected} && input.checkVisibility() !== ${expected}),
        detail.scrollHeight <= detail.clientHeight + 1,
        !document.getElementById('stage').hasAttribute('data-keyboard-open'),
      ];
    })()`), [true, true, true, true], `${width} × ${height} · ${language}`);
  };
  await openView(...portrait, language, 'leonids-2001');
  // Scroll both ways by hand. The edge, not the previously selected
  // preset or the first row under the active shortcut, must survive reflow.
  await evaluate("document.getElementById('open-showers').click()");
  const list = "document.getElementById('shower-options')";
  for (const [size, atEnd] of [[compact, false], [portrait, true]]) {
    await evaluate(`${list}.scrollTop = ${atEnd ? list + '.scrollHeight' : '0'}`);
    const index = atEnd ? 2 : 0;
    await waitFor(`document.getElementById('shower-groups').children[${index}].hasAttribute('aria-current')`);
    await layout(size);
    await waitFor(`innerWidth === ${size[0]} && ${compactLayout} === ${size === compact}`);
    assert(await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const list = ${list};
      const distance = ${atEnd} ? list.scrollHeight - list.clientHeight - list.scrollTop : list.scrollTop;
      resolve(Math.abs(distance) <= 1);
    })))`), 'The picker lost its scroll edge on rotation');
  }
  await evaluate("document.getElementById('shower-menu').close()");
  const geometry = ids => evaluate(`${JSON.stringify(ids)}.map(id => {
    const { x, y, width, height } = document.querySelector(id.startsWith('#') ? id : '#' + id).getBoundingClientRect();
    return [x, y, width, height];
  })`);
  const simulateEdit = (id, value, type) => evaluate(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${value};
    field.dispatchEvent(new Event('${type}', { bubbles: true }));
  })()`);
  const values = () => evaluate("['zhr', 'population'].map(id => document.getElementById(id).value)");
  const editor = "document.getElementById('shower-editor')";
  const stageFlag = name => `document.getElementById('stage').hasAttribute('${name}')`;
  const rotationOccluded = "Boolean(document.querySelector('dialog[data-rotation-occluded]'))";
  const setVisual = (width, height, top, left = 0) => evaluate(`setVisual(${width}, ${height}, ${top}, ${left})`);
  await evaluate(`window.setVisual = (width, height, top, left) => {
    Object.defineProperties(visualViewport, {
      width: { configurable: true, get: () => width },
      height: { configurable: true, get: () => height },
      offsetTop: { configurable: true, get: () => top },
      offsetLeft: { configurable: true, get: () => left },
    });
    visualViewport.dispatchEvent(new Event('resize'));
  };
  window.restoreVisual = () => {
    delete visualViewport.width;
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    delete visualViewport.offsetLeft;
    visualViewport.dispatchEvent(new Event('resize'));
  };`);
  const rotateWithKeyboard = async (dialogId, nextFocus) => {
    await layout(compact);
    await waitFor(`${compactLayout} && ${rotationOccluded}`);
    const hidden = () => evaluate(`getComputedStyle(document.getElementById('${dialogId}')).visibility === 'hidden'`);
    assert(await hidden(), 'The stale portrait viewport must not expose a landscape dialog');
    await setVisual(compact[0], 3, 33);
    await delay(80);
    assert(await hidden(), 'The keyboard closing can report only a few visible pixels');
    assert(await evaluate(`document.getElementById('${dialogId}').clientHeight >= 200`),
      'Transient viewport geometry must not collapse the dialog');
    await setVisual(...compact, 16);
    await delay(80);
    assert(await hidden(), 'A viewport still panned by the keyboard is not ready');
    await setVisual(...compact, 0, 24);
    await delay(80);
    assert(await hidden(), 'A horizontally panned viewport must also settle before the dialog is revealed');
    await evaluate('restoreVisual()');
    await waitFor(`!${rotationOccluded}`);
    assert(!(await hidden()));
    assert.equal(await evaluate('document.activeElement.id'), nextFocus);
    await fit(compact, true);
  };
  await evaluate("document.getElementById('open-shower-editor').click()");
  await simulateEdit('zhr', 4567, 'input');
  await simulateEdit('population', 2.73, 'input');
  await evaluate("document.getElementById('population').focus()");
  await setVisual(portrait[0], 240, 19);
  await waitFor("document.getElementById('stage').hasAttribute('data-keyboard-open')");
  await rotateWithKeyboard('shower-editor', 'population-slider');
  assert.deepEqual(await values(), ['4567', '2.73']);
  const readouts = () => evaluate(`[...document.querySelectorAll('.shower-field:not([hidden]) .shower-value-readout')].map(readout => [
    readout.textContent, readout.checkVisibility(), readout.classList.contains('shower-metric-edited'),
  ])`);
  assert.deepEqual(await readouts(), [['4,567', true, true], ['2.73', true, true]]);
  const editorLayout = ['shower-editor', 'zhr-slider', 'population-slider', '#shower-editor .edit-done'];
  const before = await geometry(editorLayout);
  await simulateEdit('zhr-slider', 200, 'change');
  await simulateEdit('population-slider', 1.5, 'input');
  assert.deepEqual(await geometry(editorLayout), before, 'Readout changes must keep the sliders and Done steady');
  assert.equal((await readouts())[0][0], '200,000');
  await fit(portrait, false);
  assert.deepEqual(await values(), ['200000', '1.5']);
  assert(await evaluate("new URLSearchParams(location.hash.slice(1)).get('r') !== '1.5'"));
  await simulateEdit('zhr', 200001, 'input');
  await evaluate("document.getElementById('zhr').focus()");
  await fit(boundary, true);
  assert.equal((await readouts())[0][0], '200,000', 'Only the applied value is shown beside the slider');
  await fit(portrait, false);
  assert.equal((await values())[0], '200000', 'Rotating preserves the last valid preview');
  assert(await evaluate("document.getElementById('zhr').validity.valid"));
  await fit(boundary, true);
  await waitFor(`!${rotationOccluded}`);
  await evaluate(`${editor}.querySelector('.edit-done').click()`);
  assert(await evaluate(`!${editor}.open`), 'A hidden invalid entry must not block dismissal');
  await evaluate("document.getElementById('open-shower-editor').click()");
  assert.equal((await values())[0], '200000');
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click(); document.getElementById('reset-preset').click(); document.getElementById('open-shower-editor').click()");
  assert((await readouts()).every(([, visible, edited]) => visible && !edited));
  await fit([932, 449], false);
  assert((await readouts()).every(([, visible]) => !visible));
  // Missing viewport recovery events must not strand the modal.
  await fit(portrait, false);
  await evaluate("document.getElementById('population').focus()");
  await setVisual(portrait[0], 240, 0);
  await waitFor(stageFlag('data-keyboard-open'));
  await layout(compact);
  await waitFor(rotationOccluded);
  await waitFor(`!${rotationOccluded}`);
  assert(await evaluate(`${editor}.open && getComputedStyle(${editor}).visibility === 'visible'`));
  await evaluate('restoreVisual()');
  await evaluate(`${editor}.close()`);

  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  const choice = () => evaluate(`(() => {
    const pin = document.getElementById('map-target-pin');
    return [pin.hidden, pin.style.left, pin.style.top, document.getElementById('map-location').textContent,
      document.getElementById('map-peaks').hidden,
      document.getElementById('map-time').dateTime,
      document.querySelector('#peak-map .edit-done').disabled];
  })()`);
  const mapLayout = ['peak-map', 'world-map', '#peak-map .edit-done'];
  await fit(compact, true);
  const noSelectionLayout = await geometry(mapLayout);
  await pickMapPoint(evaluate, 0.5, 0.98);
  const unavailable = await choice();
  assert(!unavailable[4] && !unavailable[6], 'A pin without a visible peak can still be kept');
  assert.deepEqual(await geometry(mapLayout), noSelectionLayout);
  await fit(portrait, false);
  assert.deepEqual(await choice(), unavailable);
  await evaluate(`{
    const search = document.getElementById('map-search');
    search.focus();
    search.value = 'Tokyo';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await waitFor("document.querySelector('#map-search-results [role=option]')");
  await setVisual(portrait[0], 240, 0);
  await waitFor(stageFlag('data-keyboard-open'));
  await send('Emulation.setSafeAreaInsetsOverride', { insets: {left: 59, right: 0} });
  try {
    await rotateWithKeyboard('peak-map', 'world-map');
    const [x, , width] = (await geometry(['peak-map']))[0];
    assert(Math.abs(x + width / 2 - compact[0] / 2) < 0.5,
      'A map rotated with a left-side cutout must stay centered');
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {left: 0, right: 59} });
    assert.equal((await geometry(['peak-map']))[0][0], x, 'Moving the cutout to the opposite side must not shift the map');
  } finally {
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
  assert(await evaluate("document.getElementById('map-search-popup').hidden"));
  assert.deepEqual(await choice(), unavailable);
  await fit(tall, false);
  assert.equal(await evaluate("document.getElementById('map-search').value"), 'Tokyo');
  const [searchX, searchY, searchWidth, searchHeight] = (await geometry(['map-search']))[0];
  const click = { x: searchX + searchWidth / 2, y: searchY + searchHeight / 2, button: 'left', clickCount: 1 };
  await send('Input.dispatchMouseEvent', { ...click, type: 'mousePressed' });
  await send('Input.dispatchMouseEvent', { ...click, type: 'mouseReleased' });
  await waitFor("document.querySelector('#map-search-results [role=option]')");
  await evaluate("document.querySelector('#map-search-results [role=option]').click()");
  const city = await choice();
  assert(!city[4] && city[5] && !city[6]);
  await fit(compact, true);
  assert.deepEqual(await choice(), city);
  assert.deepEqual(await geometry(mapLayout), noSelectionLayout);
  // Pick a point in the overlap using normalized coordinates from the same map.
  await pickMapPoint(evaluate, .94, .05);
  const overlap = await choice();
  assert(!overlap[4] && overlap[5] && !overlap[6]);
  assert.deepEqual(await geometry(mapLayout), noSelectionLayout);
  await fit(portrait, false);
  assert.deepEqual(await choice(), overlap);
  await evaluate("document.querySelector('#map-peaks > :last-child').click()");
  const selected = await choice();
  assert.notEqual(selected[3], overlap[3], 'The map card moves to the recommended site');
  assert.equal(selected[5], overlap[5], 'The primary card returns to the same peak');
  await fit(compact, true);
  assert.deepEqual(await choice(), selected);
  await fit(portrait, false);
  assert.deepEqual(await choice(), selected);
  await fit(compact, true);
  await evaluate("document.querySelector('#peak-map .edit-done').click()");
  await waitFor("!document.getElementById('peak-map').open");
  assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('utc')"), selected[5]);
  console.log(`Short landscape rotation, live values, and map selection passed · ${language}`);
}

export async function checkKeyboardFocus({ send, evaluate }) {
  await evaluate("document.querySelector('#open-shower-editor').click()");
  for (const expected of ['zhr', 'zhr-slider', 'population', 'population-slider', 'edit-cancel', 'edit-done']) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
    const focus = await evaluate(`(() => {
      const element = document.activeElement;
      return { id: element.id || element.classList.item(element.classList.length - 1), visible: element.matches(':focus-visible'),
        outline: getComputedStyle(element, element.matches('.edit-done') ? '::before' : null).outlineStyle };
    })()`);
    assert.deepEqual(focus, { id: expected, visible: true, outline: 'solid' });
  }
  await evaluate("document.querySelector('#shower-editor').close()");
}
