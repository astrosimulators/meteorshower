// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { checkLabelReferences } from './layout.mjs';
import { mapReady, peakPositioned, pickMapPoint } from './planning-helpers.mjs';

function keyboardInput(send) {
  return async (key, windowsVirtualKeyCode) => {
    const text = key === 'Enter' ? '\r' : '';
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, text });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
  };
}

// A disabled button can still match :active. Inspect the painted surface
// while the pointer is down, before a click would fire.
export async function checkButtonFeedback({ openView, send, evaluate, waitFor }) {
  await openView(1024, 768, 'en', 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  async function press(id, disabled) {
    const button = `document.querySelector('${id}')`;
    const paint = () => evaluate(`[getComputedStyle(${button}).backgroundColor,
      getComputedStyle(${button}, '::before').backgroundColor, getComputedStyle(${button}).color]`);
    const point = await evaluate(`(() => {
      const { x, y, width, height } = ${button}.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    assert.equal(await evaluate(`${button}.matches(':disabled, [aria-disabled=true]')`), disabled, id);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    const idle = await paint();
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    const hover = await paint();
    if (disabled) assert.deepEqual(hover, idle, id + ' disabled hover');
    else assert.notDeepEqual(hover, idle, id + ' hover');
    const click = { ...point, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...click });
    try {
      if (disabled) assert.deepEqual(await paint(), idle, id + ' disabled press');
      else assert.notDeepEqual(await paint(), hover, id + ' pressed must differ from hover');
    } finally {
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click });
    }
  }
  const key = keyboardInput(send);
  const dismiss = async id => {
    await waitFor(`document.querySelector('${id}').ariaExpanded === 'true'`);
    await key('Escape', 27);
    await waitFor(`document.activeElement.matches('${id}') && document.activeElement.ariaExpanded === 'false'`);
  };
  const focusFill = () => evaluate('getComputedStyle(document.activeElement).backgroundColor');
  const idleFill = await evaluate("getComputedStyle(document.querySelector('#open-sky-controls')).backgroundColor");
  for (const id of ['#open-info', '#open-share', '#open-sky-controls']) {
    await press(id, false);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    await dismiss(id);
    assert.equal(await focusFill(), idleFill, id + ' stayed highlighted after click and Escape');
  }
  // Focus returned to Settings. Keyboard navigation must still start there.
  await key('Tab', 9);
  assert.equal(await evaluate('document.activeElement.id'), 'open-share');
  const keyboardFill = await focusFill();
  assert.notEqual(keyboardFill, idleFill);
  await key('Enter', 13);
  await dismiss('#open-share');
  assert.equal(await focusFill(), keyboardFill, 'Keep keyboard focus visible across dismissal');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100 });
  assert.equal(await focusFill(), idleFill, 'Returning to the mouse should clear the keyboard highlight');
  assert.equal(await evaluate('document.activeElement.id'), 'open-share');
  await key('Tab', 9);
  assert(await evaluate(`(() => {
    const edit = document.getElementById('open-shower-editor');
    edit.focus();
    const face = getComputedStyle(edit.querySelector('.shower-action-label'));
    const target = getComputedStyle(edit);
    return face.outlineStyle === 'solid' && target.outlineStyle === 'none'
      && target.backgroundColor === 'rgba(0, 0, 0, 0)';
  })()`), 'Edit highlights its label without highlighting the meteor count');
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  await press('#peak-map .edit-done', false);
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  await pickMapPoint(evaluate, 0.5, 0.98);
  await press('#map-peaks button:last-child', false);
  await press('#peak-map .edit-done', false);
  assert(await evaluate("location.hash.includes('lat=26.5&lon=128')"));
  await evaluate("document.getElementById('open-peak-map').click()");
  await waitFor(mapReady);
  await evaluate("document.getElementById('world-map').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))");
  await press('#peak-map .edit-done', false);
  await waitFor("!document.getElementById('peak-map').open");
  await openView(1024, 768, 'en', 'perseids&year=1900');
  await evaluate("document.getElementById('open-night-time').click()");
  await press('#calendar-previous', true);
  await waitFor(peakPositioned);
  await press('#night-targets [data-primary]', false);
  await evaluate("document.querySelector('#night-time .edit-cancel').click()");
}

export async function checkContextualInfo({ site, send, evaluate, waitFor, openView }) {
  await openView(320, 568, 'en', 'leonids-1966');
  await evaluate("document.getElementById('open-night-time').click()");
  const readout = () => evaluate(`['night-range', 'night-zhr', 'night-utc'].map(id => {
    const element = document.getElementById(id);
    return element.value ?? element.textContent;
  })`);
  const before = await readout();
  await evaluate("window.openCount = 0; window.open = () => { openCount++; }; document.getElementById('night-curve-source').click()");
  await waitFor("document.querySelector('#info-content #leonids-1966-activity')");
  assert(await evaluate("document.getElementById('night-time').open && document.getElementById('info-menu').open"));
  assert(await evaluate("!document.getElementById('info-back').hidden"));
  assert.equal(await evaluate('openCount'), 0);
  assert.equal(await evaluate('location.pathname'), site.pathname);
  assert(await evaluate(`[...document.querySelectorAll('#info-content a')].every(link => link.target === '_blank')`));
  assert.equal(await evaluate("document.querySelectorAll('#info-content > p').length"), 1);
  const contentsTop = () => evaluate(`(() => {
    const contents = document.getElementById('info-contents');
    const text = document.createRange();
    text.selectNodeContents(contents);
    const article = document.getElementById('info-content').getBoundingClientRect();
    if (Math.abs(text.getBoundingClientRect().left - article.left) > 1) throw Error('Contents is indented');
    return contents.getBoundingClientRect().top;
  })()`);
  const excerptTop = await contentsTop();
  await evaluate("document.getElementById('info-full-reference').click()");
  await waitFor("document.querySelectorAll('#info-content > p').length > 1");
  assert.equal(await contentsTop(), excerptTop, 'Contents moved when opening a longer reference');
  await evaluate("document.getElementById('info-contents').click()");
  await waitFor("!document.getElementById('info-index').hidden");
  assert.equal(await evaluate("document.querySelectorAll('#info-topics > :is(button, details)').length"), 5);
  await evaluate(`document.querySelector('#info-topics summary').click();
    const topic = document.querySelector('#info-topics [data-topic="leonids-2001"]');
    topic.scrollIntoView({ block: 'center' });
    topic.click();`);
  await waitFor("document.querySelector('#info-content #leonids-2001-activity')");
  await evaluate("document.getElementById('info-back').click()");
  await waitFor("document.activeElement.dataset.topic === 'leonids-2001'");
  assert(await evaluate(`(() => {
    const button = document.activeElement.getBoundingClientRect();
    const list = document.querySelector('#info-menu .dialog-scroll').getBoundingClientRect();
    return button.top >= list.top && button.bottom <= list.bottom;
  })()`), 'Returning to contents should keep the last reference in view');
  await evaluate("document.querySelector('#info-menu .dialog-close').click()");
  await waitFor("!document.getElementById('info-menu').open && document.activeElement.id === 'night-curve-source'");
  assert(await evaluate("document.getElementById('night-time').open"));
  assert.deepEqual(await readout(), before);
  await evaluate("document.getElementById('night-curve-source').click()");
  await waitFor("document.querySelector('#info-content #leonids-1966-activity')");
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor("!document.getElementById('info-menu').open && document.getElementById('night-time').open");
  await evaluate("document.getElementById('night-time').close()");
}

export async function checkEditorReset({ openView, evaluate, waitFor }, width, height, language) {
  await openView(width, height, language, 'leonids-1966');
  await waitFor("document.getElementById('startup-screen').hidden");
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const open = () => click('#open-shower-editor');
  const done = () => click('#shower-editor .edit-done');
  const fields = () => evaluate(`['zhr', 'population', 'zhr-slider', 'population-slider'].map(id =>
    document.getElementById(id).valueAsNumber)`);
  const published = () => evaluate(`['zhr', 'r'].map(key => new URLSearchParams(location.hash.slice(1)).get(key))`);
  const geometry = () => evaluate(`[...document.querySelectorAll(
    '#shower-editor, #zhr-slider, #population-slider, .editor-estimate, #shower-editor :is(.edit-cancel,.edit-done)'
  )].map(n => {
    const { x, y, width, height } = n.getBoundingClientRect();
    return [x, y, width, height];
  })`);
  const rate = "document.getElementById('editor-rate').textContent";
  const inactive = language === 'en' ? 'No shower activity' : '当前无流星雨活动';
  const checkInactiveEditor = async () => {
    await waitFor(`document.querySelector('.editor-estimate').textContent === '${inactive}'`);
    assert.equal(await evaluate(rate), '');
  };
  const activeRate = `/[1-9]/.test(${rate})`;
  const amber = await evaluate(`(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--edited)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  })()`);
  const checkRate = async (id, edited) => {
    const count = `document.getElementById('${id}')`;
    await waitFor(`/[0-9]/.test(${count}.textContent) && ${count}.checkVisibility()`);
    const [color, units] = await evaluate(`(() => {
      const value = ${count};
      const label = value.id === 'night-rate' ? value.nextElementSibling : value.parentElement;
      return [getComputedStyle(value).color, getComputedStyle(label).color];
    })()`);
    assert.equal(color === amber, edited, id + ' should follow the current preset comparison');
    assert.notEqual(units, amber, id + ' units should stay neutral');
  };
  const checkZhr = async edited => {
    for (const [trigger, dialog, selector] of [
      ['open-showers', 'shower-menu', '.shower-option[aria-current] .shower-metrics > :last-child'],
      ['open-peak-map', 'peak-map', '#map-peaks button > :last-child'],
      ['open-night-time', 'night-time', '#night-zhr'],
    ]) {
      await click('#' + trigger);
      if (edited && dialog === 'peak-map') {
        await waitFor(mapReady);
        assert.equal(await evaluate("document.getElementById('map-status').textContent"), inactive);
      }
      if (edited && dialog === 'night-time') {
        assert.equal(await evaluate("document.getElementById('night-rate').textContent"),
          language === 'en' ? 'No activity' : '无活动');
      }
      const result = await evaluate(`(() => {
        const label = document.querySelector('${selector}');
        const number = label.lastElementChild;
        return [number.textContent, getComputedStyle(number).color, getComputedStyle(label).color];
      })()`);
      assert.equal(result[0], edited ? '0' : '≈90,000', dialog);
      assert.equal(result[1] === amber, edited, dialog);
      assert.notEqual(result[2], amber, 'ZHR label should stay neutral');
      await click('#' + dialog + (dialog === 'shower-menu' ? ' .dialog-close' : ' .edit-cancel'));
    }
  };
  await checkRate('active-rate', false);
  await open();
  await waitFor(activeRate);
  await checkRate('editor-rate', false);
  assert(await evaluate("document.getElementById('editor-reset').hidden"));
  const preset = await fields();
  const initial = await geometry();
  const reset = async () => {
    await evaluate("document.getElementById('editor-reset').focus()");
    await click('#editor-reset');
    assert(await evaluate(`document.getElementById('shower-editor').open &&
      document.activeElement === document.querySelector('#shower-editor .edit-cancel') &&
      document.getElementById('editor-reset').hidden && document.getElementById('reset-preset').hidden &&
      document.getElementById('editor-shower-modified').inert`));
    await waitFor(activeRate);
    await checkRate('editor-rate', false);
    assert.deepEqual(await fields(), preset);
    assert.deepEqual(await geometry(), initial);
  };

  const slide = (id, value) => evaluate(`{
    const slider = document.getElementById('${id}-slider');
    slider.value = ${value};
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  // A population edit alone affects the estimate even with the original ZHR.
  await slide('population', 3);
  await checkRate('editor-rate', true);
  await done();
  await checkRate('active-rate', true);
  await checkZhr(false);
  await click('#open-night-time');
  await checkRate('night-rate', true);
  await click('#night-time .edit-cancel');
  await open();
  await slide('zhr', 0);
  await checkInactiveEditor();
  assert.deepEqual(await geometry(), initial);
  assert(await evaluate(`(() => {
    const button = document.getElementById('editor-reset');
    const box = button.getBoundingClientRect();
    const cancel = document.querySelector('#shower-editor .edit-cancel').getBoundingClientRect();
    return box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right + 8 <= cancel.left &&
      box.top === cancel.top && box.bottom <= innerHeight && button.scrollWidth <= button.clientWidth + 1;
  })()`), 'Reset needs a separate, reachable target');
  const [edit, editorReset, viewerReset] = await evaluate(`[
    '#open-shower-editor .shower-action-label', '#editor-reset', '#reset-preset .shower-action-label']
    .map(selector => getComputedStyle(document.querySelector(selector)).color)`);
  assert.equal(editorReset, edit, 'Editor Reset should match Edit');
  assert.equal(viewerReset, edit, 'Viewer Reset should match Edit');
  assert.notEqual(edit, amber);
  const edits = await fields();
  await done();
  assert.deepEqual(await published(), ['0', '3']);
  await waitFor("document.getElementById('active-rate').textContent === ''");
  assert.notEqual(await evaluate("getComputedStyle(document.getElementById('active-shower-metrics')).color"), amber);

  await checkZhr(true);
  // Reset as the first action on reopening must still be reversible.
  await open();
  await reset();
  assert.deepEqual(await published(), ['0', '3']);
  await click('#shower-editor .edit-cancel');
  await checkZhr(true);
  await open();
  assert.deepEqual(await fields(), edits);
  await checkInactiveEditor();
  await reset();
  await done();
  assert.deepEqual(await published(), ['90000', '2.5']);
  await checkZhr(false);
  await checkRate('active-rate', false);
  await click('#open-night-time');
  await checkRate('night-rate', false);
  await click('#night-time .edit-cancel');
}

export async function checkShowerSliders({ send, evaluate, waitFor }) {
  await evaluate("document.getElementById('open-shower-editor').click()");
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const slider = await evaluate(`(() => {
    const input = document.getElementById('zhr-slider');
    const { x, y, width, height } = input.getBoundingClientRect();
    return { x, y: y + height / 2, width, progress: input.valueAsNumber / Number(input.max) };
  })()`);
  const peak = "new URLSearchParams(location.hash.slice(1)).get('zhr')";
  const initialPeak = await evaluate(peak);
  const initialR = await evaluate("new URLSearchParams(location.hash.slice(1)).get('r')");
  assert(await evaluate(`(() => {
    const input = document.getElementById('zhr');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('editor-shower-modified').inert;
  })()`), 'An unchanged draft should leave Modified hidden');
  const touch = (type, touchPoints = []) => send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [{ x: slider.x + 7 + (slider.width - 14) * slider.progress, y: slider.y }]);
  await touch('touchMove', [{ x: slider.x + slider.width - 8, y: slider.y }]);
  await waitFor(`document.getElementById('zhr').value !== ${JSON.stringify(initialPeak)}`);
  assert.equal(await evaluate(peak), initialPeak, 'Dragging previews the number without publishing');
  const preview = await evaluate("document.getElementById('zhr').value");
  assert(await evaluate("!document.getElementById('editor-shower-modified').inert"), 'A slider preview should show Modified');
  await touch('touchEnd');
  assert.equal(await evaluate(peak), initialPeak);
  assert.equal(await evaluate("document.getElementById('zhr').value"), preview);
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });

  const state = id => evaluate(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    const slider = document.getElementById(input.id + '-slider');
    return [input.valueAsNumber, slider.valueAsNumber, slider.getAttribute('aria-valuetext')];
  })()`);
  const fieldColorsMatch = edited => evaluate(`(() => {
    const editor = document.getElementById('shower-editor');
    const reference = document.createElement('span');
    reference.style.color = 'var(${edited ? '--edited' : '--ink'})';
    editor.append(reference);
    const color = getComputedStyle(reference).color;
    reference.remove();
    return [...editor.querySelectorAll('.shower-field:not([hidden]) .shower-field-value input')].every(input => getComputedStyle(input).color === color);
  })()`);
  const move = (id, value, type) => evaluate(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event(${JSON.stringify(type)}, { bubbles: true }));
    if (input.type === 'number') input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await move('zhr-slider', 0, 'change');
  assert.deepEqual(await state('zhr'), [0, 0, '0']);
  assert.equal(await evaluate(peak), initialPeak);
  await move('zhr-slider', 200, 'change');
  assert.deepEqual(await state('zhr'), [200000, 200, '200,000']);
  await move('zhr', 4567, 'input');
  const [exactPeak, position, announcedPeak] = await state('zhr');
  assert.equal(exactPeak, 4567);
  assert(position > 0 && position < 200 && announcedPeak === '4,567');
  await move('zhr', 200001, 'input');
  assert.equal((await state('zhr'))[1], position, 'Invalid numbers leave the slider at the applied value');
  await move('zhr', 4567, 'input');

  await move('population-slider', 2.4, 'change');
  assert.deepEqual(await state('population'), [2.4, 2.4, '2.4']);
  await move('population', 2.73, 'input');
  assert.deepEqual(await state('population'), [2.73, 2.7, '2.73']);
  await move('population-slider', 3.1, 'input');
  await move('zhr', 4568, 'input');
  assert.deepEqual(await state('population'), [3.1, 3.1, '3.1'], 'A second edit must preserve the active slider preview');
  await move('population-slider', 3.1, 'pointercancel');
  assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('r')"), initialR);
  await move('population', 2.73, 'input');
  await move('zhr', 4567, 'input');
  const displaySpeed = () => evaluate("document.querySelector('#editor-shower-name > :nth-child(2)').textContent");
  assert.equal(await displaySpeed(), '71 km/s');
  assert(await fieldColorsMatch(true), 'Both edited number fields should display the edited color');
  await evaluate("document.querySelector('#shower-editor .edit-done').click()");
  await waitFor("!document.getElementById('shower-editor').open");
  await waitFor(`(() => {
    const fields = new URLSearchParams(location.hash.slice(1));
    return fields.get('zhr') === '4567' && fields.get('r') === '2.73' && !fields.has('speed');
  })()`);

  await evaluate("document.getElementById('open-shower-editor').click()");
  assert.equal((await state('zhr'))[0], 4567);
  await move('zhr', 200001, 'input');
  await evaluate("document.querySelector('#shower-editor .edit-done').click()");
  assert(await evaluate("document.querySelector('#shower-editor').open"), 'Invalid input blocks Done');
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click()");
  await waitFor("!document.getElementById('shower-editor').open");
  await evaluate("document.getElementById('open-shower-editor').click()");
  assert.equal((await state('zhr'))[0], 4567, 'Closing with an invalid draft must retain the last valid edit');
  await evaluate("document.getElementById('zhr').focus()");
  for (const type of ['rawKeyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  }
  await waitFor("!document.getElementById('shower-editor').open");
  await evaluate("document.getElementById('reset-preset').click()");
  await evaluate("document.getElementById('open-shower-editor').click()");
  assert.equal((await state('zhr'))[0], Number(initialPeak));
  assert.deepEqual(await state('population'), [Number(initialR), Number(initialR), initialR]);
  assert.equal(await displaySpeed(), '71 km/s');
  assert(await evaluate("document.getElementById('editor-shower-modified').inert"));
  assert(await fieldColorsMatch(false), 'Reset should restore the default number field color');
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click()");

  // Reconfigure the same editor across showers without snapping off-step presets.
  const select = id => evaluate(`document.getElementById('open-showers').click();
    document.querySelector('[data-preset="${id}"]').click();
    document.getElementById('open-shower-editor').click();`);
  await select('draconids-2098');
  assert.equal(await displaySpeed(), '23.5 km/s');
  assert.match(await evaluate("document.querySelector('[data-preset=draconids-2098] .shower-metrics').textContent"),
    /Oct 5.*ZHR/);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#shower-editor .shower-field:not([hidden]) input[type=number]')].map(i => i.id)"),
    ['zhr', 'population']);
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click()");
  await select('leonids-2002');
  assert.equal((await state('population'))[0], 2.75);
  assert(await evaluate("document.getElementById('editor-shower-modified').inert"));
  assert.equal(await displaySpeed(), '71 km/s');
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click()");
  await select('leonids-2001');
  assert.equal(await evaluate("new URLSearchParams(location.hash.slice(1)).get('shower')"), 'leonids-2001');
  await evaluate("document.querySelector('#shower-editor .edit-cancel').click()");
}

export async function checkToolbar(session) {
  const { site, evaluate, waitFor, appReady, openWithLanguage } = session;
  await evaluate("document.getElementById('open-sky-controls').click()");
  assert(await evaluate(`(() => {
    const labelWeight = getComputedStyle(document.querySelector('#toggle-constellations span')).fontWeight;
    const headingWeight = getComputedStyle(document.querySelector('#sky-controls .settings-heading')).fontWeight;
    return Number(labelWeight) >= 600 && labelWeight === headingWeight;
  })()`));
  assert(await evaluate(`[...document.querySelectorAll('#sky-controls .settings-section')]
    .every(section => !section.hidden && section.getClientRects().length)`));
  await evaluate(`document.getElementById('toggle-constellations').click();
    document.querySelector('[data-panorama=guereins]').click();
    document.querySelector('[data-language="zh-CN"]').click();`);
  assert.deepEqual(await evaluate(`[
    document.getElementById('sky-controls').open,
    document.getElementById('toggle-constellations').getAttribute('aria-checked'),
    document.querySelector('[data-panorama=guereins]').getAttribute('aria-pressed'),
    document.documentElement.lang,
  ]`), [true, 'true', 'true', 'zh-CN']);
  await evaluate("document.getElementById('sky-controls').close()");
  await evaluate("document.getElementById('open-info').click()");
  await waitFor("document.querySelector('#info-topics button')");
  assert.match(await evaluate("document.getElementById('info-overview').textContent"), /流星雨模拟器/);
  await evaluate("document.querySelector('#info-topics [data-topic=software]').click()");
  await waitFor("document.querySelector('#info-content #software')");
  assert.equal(await evaluate("location.pathname"), site.pathname);
  await checkLabelReferences(session);
  await evaluate("document.getElementById('info-menu').close()");

  await evaluate(`document.getElementById('open-showers').click();
    document.querySelector('[data-preset=leonids-2001]').click();
    document.getElementById('open-shower-editor').click();
    const zhr = document.getElementById('zhr');
    zhr.value = '4567';
    zhr.dispatchEvent(new Event('input', { bubbles: true }));
    zhr.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#shower-editor .edit-done').click();`);
  await waitFor("new URLSearchParams(location.hash.slice(1)).get('zhr') === '4567'");
  await evaluate(`const range = document.getElementById('bortle-range');
    range.value = '9';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    engine.core.observer.roll = 0.25;
    engine.core.fov = 2.1;`);
  await evaluate(`window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => copied.push(text),
    } });
    document.getElementById('open-share').click();
    document.querySelector('[data-share=view]').click();`);
  await waitFor("!document.getElementById('share-menu').open");
  assert.equal(await evaluate("document.getElementById('event-note').textContent"), '链接已复制');
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.execCommand = command => {
      const selected = document.activeElement;
      if (command !== 'copy' || selected.id !== 'share-url' ||
          selected.selectionEnd - selected.selectionStart !== selected.value.length) return false;
      copied.push(selected.value);
      return true;
    };
    document.getElementById('open-share').click();
    document.querySelector('[data-share=shower]').click();`);
  const [current, preset] = (await evaluate('copied')).map(url => new URL(url));
  assert.equal(current.pathname, site.pathname);
  assert.equal(await evaluate('location.search'), '?diagnostics=1');
  assert.equal(await evaluate("localStorage.getItem('meteor-planetarium-language')"), 'zh-CN');
  assert.equal(current.search, '');
  assert.equal(preset.search, current.search);
  assert.equal(preset.hash, '#shower=leonids-2001');
  const fields = new URLSearchParams(current.hash.slice(1));
  assert.equal(fields.get('zhr'), '4567');
  assert(!fields.has('speed'));
  assert.equal(fields.get('bortle'), '9');
  assert.equal(fields.get('constellations'), 'on');
  assert.equal(fields.get('panorama'), 'guereins');
  assert(Math.abs(Number(fields.get('fov')) - 2.1 * 180 / Math.PI) < 0.000001);
  await waitFor("!document.getElementById('share-menu').open");
  assert.equal(await evaluate("document.getElementById('event-note').textContent"), '链接已复制');
  await waitFor("document.getElementById('event-note').textContent === ''");
  // A previous clipboard permission request can settle after the menu reopens.
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => new Promise(resolve => { window.completeCopy = resolve; }),
    } });
    document.getElementById('open-share').click();
    document.querySelector('[data-share=view]').click();
    document.getElementById('share-menu').close();
    document.getElementById('open-share').click();
    completeCopy();`);
  assert(await evaluate("document.getElementById('share-menu').open && !document.getElementById('event-note').textContent"));
  await evaluate(`document.getElementById('share-menu').close();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.execCommand = () => false;
    document.getElementById('open-share').click();
    document.querySelector('[data-share=shower]').click();`);
  assert(await evaluate("document.getElementById('share-menu').open && !document.getElementById('share-url').hidden"));
  assert.equal(await evaluate("document.getElementById('event-note').textContent"), '');
  assert.equal(await evaluate("document.getElementById('share-status').textContent"), '请复制已选中的链接。');
  assert.equal(await evaluate("document.getElementById('share-url').value"), preset.href);

  await openWithLanguage(current, 'en');
  await waitFor(appReady);
  assert.equal(await evaluate('document.documentElement.lang'), 'en');
  assert.equal(await evaluate("document.getElementById('bortle-range').value"), '9');
  await evaluate(`location.hash = ${JSON.stringify(preset.hash)}`);
  await waitFor("document.getElementById('bortle-range').value === '1'");
  assert.equal(await evaluate("document.getElementById('toggle-constellations').getAttribute('aria-checked')"), 'false');
  assert.equal(await evaluate("document.querySelector('[data-panorama=high-tatras]').getAttribute('aria-pressed')"), 'true');
  const presetFields = new URLSearchParams((await evaluate('location.hash')).slice(1));
  assert.equal(presetFields.get('shower'), 'leonids-2001');
  assert.notEqual(presetFields.get('zhr'), '4567');
  assert.notEqual(presetFields.get('fov'), fields.get('fov'));
  assert.equal(presetFields.has('roll'), false);

  await openWithLanguage(preset, 'zh-CN');
  await waitFor(appReady);
  assert.equal(await evaluate('location.search'), '');
  assert.equal(await evaluate('document.documentElement.lang'), 'zh-CN');
  const opened = new URLSearchParams((await evaluate('location.hash')).slice(1));
  for (const param of ['shower', 'utc', 'zhr', 'lat', 'lon', 'fov', 'panorama']) {
    assert.equal(opened.get(param), presetFields.get(param), `Fresh preset opens with default ${param}`);
  }
}

export async function checkVisitorControls({ openView, evaluate, waitFor, send }, language) {
  await openView(300, 550, language, 'leonids-1966');
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const key = keyboardInput(send);
  await click('#open-showers');
  await evaluate("document.querySelector('#shower-groups [aria-current]').focus()");
  for (const [name, code, index] of [['ArrowLeft', 37, 0], ['End', 35, 2], ['ArrowRight', 39, 0], ['ArrowRight', 39, 1]]) {
    await key(name, code);
    assert(await evaluate(`(() => {
      const shortcut = document.getElementById('shower-groups').children[${index}];
      const section = document.getElementById(shortcut.getAttribute('aria-controls'));
      return shortcut === document.activeElement && shortcut.getAttribute('aria-current') === 'location' &&
        section.offsetTop >= section.parentElement.scrollTop - 1 && getComputedStyle(shortcut).boxShadow === 'none';
    })()`));
  }
  await key('Enter', 13);
  assert(await evaluate("document.activeElement === document.querySelector('#shower-options section:nth-child(2) button')"));
  await click('#shower-menu .dialog-close');
  await click('#open-shower-editor');
  const param = name => evaluate(`new URLSearchParams(location.hash.slice(1)).get('${name}')`);
  const type = async (id, value) => {
    await evaluate(`document.getElementById('${id}').focus(); document.getElementById('${id}').select()`);
    for (const text of value) await send('Input.insertText', { text });
  };
  await type('zhr', '300000');
  assert.equal(await param('zhr'), '90000');
  assert(await evaluate("document.getElementById('zhr-range').checkVisibility()"));
  await click('#shower-editor .edit-cancel');
  await click('#open-shower-editor');
  assert.equal(await evaluate("document.getElementById('zhr').value"), '90000');
  await type('population', '3.1');
  assert.equal(await param('r'), '2.5');
  await key('Enter', 13);
  await waitFor("!document.getElementById('shower-editor').open");
  assert.equal(await param('r'), '3.1');
  await click('#open-shower-editor');
  await type('zhr', '12345');
  await key('Escape', 27);
  await waitFor("!document.getElementById('shower-editor').open");
  assert.equal(await param('zhr'), '90000', 'Escape discards the edit');
  const estimate = "document.getElementById('active-shower-metrics').textContent";
  const quiet = JSON.stringify(language === 'en' ? 'No shower activity' : '当前无流星雨活动');
  await click('#open-shower-editor');
  await type('zhr', '0');
  await key('Enter', 13);
  await waitFor(estimate + ' === ' + quiet);
  await click('#open-shower-editor');
  await type('zhr', '200000');
  await key('Enter', 13);
  assert.equal(await param('zhr'), '200000');
  await waitFor(estimate + ' !== ' + quiet);
  assert.equal(await evaluate("document.getElementById('event-note').textContent"), '');
  console.log('Shower shortcuts, complete numeric edits and persistent estimates passed · ' + language);
}
