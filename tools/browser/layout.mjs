// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mapReady, peakPositioned } from './planning-helpers.mjs';

// Measure the actual tap targets. Checking only the outer dialog misses a
// translated label or a validation message moving the rows beneath it.
export async function checkPopupStability({ evaluate }) {
  const changes = await evaluate(`(() => {
    const get = id => document.getElementById(id);
    const moved = [];
    function monitor(panel, selector) {
      const boxes = () => [panel, ...panel.querySelectorAll('.dialog-close, ' + selector)].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height];
      });
      const initial = boxes();
      return state => {
        if (boxes().some((box, i) => box.some((n, j) => Math.abs(n - initial[i][j]) > 0.5))) moved.push(state);
      };
    }
    get('open-sky-controls').click();
    const settings = get('sky-controls');
    const checkSky = monitor(settings, '.settings-switch, #bortle-range, .panorama-option, [data-language]');
    const original = document.documentElement.lang;
    for (const lang of [original === 'en' ? 'zh-CN' : 'en', original]) {
      settings.querySelector('[data-language="' + lang + '"]').click();
      if (document.documentElement.lang !== lang) throw Error('Language did not change');
      checkSky(lang);
    }
    settings.close();
    get('open-shower-editor').click();
    const editor = get('shower-editor');
    const checkEditor = monitor(editor, 'input, .edit-cancel, .edit-done');
    for (const input of editor.querySelectorAll('input[type="number"]:required')) {
      if (!input.getClientRects().length) continue;
      for (const value of ['', input.max, input.value]) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        checkEditor(input.id + '=' + value);
      }
    }
    editor.querySelector('.edit-cancel').click();
    return moved;
  })()`);
  assert.deepEqual(changes, [], 'Popup moved during a language switch or an edit');
}

export async function checkMainControls({ evaluate }, width, height) {
  const clipped = await evaluate(`[...document.querySelectorAll('.stage-header button, .stage-bottom button')]
    .filter(button => button.getClientRects().length)
    .filter(button => {
      const { left, top, right, bottom, width, height } = button.getBoundingClientRect();
      const minimum = button.closest('.icon-strip') ? 36 : 44;
      return left < 0 || top < 0 || right > ${width} || bottom > ${height} || width < minimum || height < minimum;
    }).map(button => button.id)`);
  assert.deepEqual(clipped, []);
  assert(await evaluate("document.getElementById('active-shower-metrics').textContent.length > 0"));
  const dock = await evaluate(`(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const center = rect => (rect.top + rect.bottom) / 2;
    const available = box('.stage-bottom');
    const row = box('.shower-dock-details');
    const parts = [...document.querySelectorAll('#active-shower-metrics, .shower-action-label')]
      .map(el => el.getBoundingClientRect()).filter(rect => rect.width);
    const title = box('#active-shower');
    const status = box('.shower-choice-status');
    const picker = box('#open-showers');
    const hideControls = box('#hide-controls');
    return {
      singleRow: row.left >= available.left - 1 && row.right <= available.right + 1 &&
        parts.every((part, i) => Math.abs(center(part) - center(row)) < 1 &&
          (!i || part.left > parts[i - 1].right)),
      fixedHeight: Math.abs(picker.height - hideControls.width) < 1 &&
        Math.abs(picker.height - hideControls.height) < 1,
      labelsFit: title.top >= picker.top && Math.max(status.bottom, title.bottom) <= picker.bottom &&
        Math.max(title.right, status.right) < box('.shower-chevron').left &&
        [...document.querySelectorAll('.shower-name, .shower-choice-status')].every(el =>
          !el.clientWidth || (el.scrollWidth <= el.clientWidth + 1 &&
            el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1)),
    };
  })()`);
  assert.deepEqual(dock, { singleRow: true, fixedHeight: true, labelsFit: true },
    'Shower dock at ' + width + ' × ' + height);
}

export async function checkLabelReferences({ evaluate }) {
  const markup = await evaluate(`(() => {
    const ids = [...document.querySelectorAll('[id]')].map(element => element.id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    const dangling = [];
    for (const attribute of ['aria-controls', 'aria-labelledby', 'aria-describedby', 'for', 'form']) {
      for (const element of document.querySelectorAll('[' + attribute + ']')) {
        for (const id of element.getAttribute(attribute).split(/\\s+/)) {
          if (id && !ids.includes(id)) dangling.push([attribute, id]);
        }
      }
    }
    const closeLabel = document.documentElement.lang === 'zh-CN' ? '关闭' : 'Close';
    const badHeaders = [...document.querySelectorAll('dialog')].filter(dialog => {
      const buttons = dialog.querySelectorAll('.dialog-header .dialog-close');
      if (dialog.querySelector('.edit-actions')) {
        const labels = [...dialog.querySelectorAll('.edit-actions button')].map(b => b.textContent);
        const expected = closeLabel === 'Close' ? ['Cancel', 'Done'] : ['取消', '完成'];
        if (dialog.id === 'shower-editor') expected.unshift(closeLabel === 'Close' ? 'Reset' : '重置');
        return !!dialog.querySelector('.dialog-header :is(input, select, button)') ||
          labels.join('/') !== expected.join('/');
      }
      return buttons.length !== 1 || buttons[0].getAttribute('aria-label') !== closeLabel ||
        buttons[0].type !== 'button' || buttons[0].nextElementSibling ||
        dialog.querySelector('.dialog-header :is(input, select, button:not(.dialog-close, .dialog-back))');
    }).map(dialog => dialog.id);
    return { duplicates, dangling, badHeaders };
  })()`);
  assert.deepEqual(markup, { duplicates: [], dangling: [], badHeaders: [] });
}

export async function checkDialog({ evaluate, waitFor }, button, width, height, minimumMapHeight = 100) {
  await evaluate(`document.getElementById(${JSON.stringify(button)}).click()`);
  await waitFor("document.querySelector('dialog[open]')");
  if (button === 'open-peak-map') await waitFor(mapReady);
  if (button === 'open-night-time') await waitFor(peakPositioned);
  if (button === 'open-info') await waitFor("!document.getElementById('info-index').hidden");
  const layout = await evaluate(`(() => {
    const dialog = document.querySelector('dialog[open]');
    const { x, y, right, bottom } = dialog.getBoundingClientRect();
    const header = getComputedStyle(dialog.querySelector('.dialog-header'));
    const title = getComputedStyle(dialog.querySelector('.dialog-header h2'));
    const close = dialog.querySelector('.dialog-header .dialog-close');
    const box = close?.getBoundingClientRect();
    const icon = close?.querySelector('svg').getBoundingClientRect();
    const closeTarget = close && {
      width: box.width, height: box.height, icon: icon.width,
      top: box.top - y, right: right - box.right,
      centered: Math.abs(box.left + box.width / 2 - icon.left - icon.width / 2) < 1 &&
        Math.abs(box.top + box.height / 2 - icon.top - icon.height / 2) < 1,
      corners: [box.left + 2, box.right - 2].every(cx =>
        [box.top + 2, box.bottom - 2].every(cy => close.contains(document.elementFromPoint(cx, cy)))),
    };
    const shell = getComputedStyle(dialog);
    const panelStyle = [shell.backgroundColor, shell.borderRadius, shell.boxShadow];
    const headerStyle = [header.padding, header.gap, title.fontSize, title.lineHeight, title.fontWeight];
    const footer = dialog.querySelector('.dialog-footer');
    const sliderOnly = document.getElementById('stage').hasAttribute('data-short-landscape');
    const sideConfirmation = dialog.id === 'peak-map' && sliderOnly;
    const footerAligned = !footer || (sideConfirmation
      ? Math.abs(footer.querySelector('.edit-done').getBoundingClientRect().right - footer.getBoundingClientRect().right) < 1
      : getComputedStyle(footer).paddingInline === header.paddingInline);
    // Compare the actual label, not the larger touch target around it.
    const misaligned = [];
    const bounds = selector => dialog.querySelector(selector).getBoundingClientRect();
    const left = bounds('.dialog-header h2').left;
    function checkText(node, edge = left, side = 'left') {
      if (!node.checkVisibility() || !node.textContent.trim()) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const offset = range.getBoundingClientRect()[side] - edge;
      if (Math.abs(offset) > 1) misaligned.push([node.id || node.className, offset]);
    }
    const labels = '.shower-options h3, .shower-option-name, #resume-custom, .shower-field-label label, #info-overview, #night-utc';
    for (const label of dialog.querySelectorAll(labels)) checkText(label);
    for (const topic of dialog.querySelectorAll('#info-topics > button, #info-topics summary')) {
      const list = dialog.querySelector('#info-topics');
      const style = getComputedStyle(list);
      checkText(topic, list.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth));
    }
    // Check the painted surface as well as the label. A zero-inset row
    // can align perfectly at rest and still crowd the text on hover.
    for (const row of dialog.querySelectorAll('.dialog-option, .dialog-footer .action-button, #calendar-upcoming, #night-tonight, #night-zoom')) {
      if (!row.getClientRects().length) continue;
      const style = getComputedStyle(row);
      const padding = Math.min(parseFloat(style.paddingLeft), parseFloat(style.paddingRight));
      if (padding < 4 || row.scrollWidth > row.clientWidth + 1) misaligned.push([row.id || row.className, padding]);
    }
    if (dialog.id === 'sky-controls') {
      checkText(dialog.querySelector('.settings-switch > span'), bounds('#bortle-label').left);
      for (const image of dialog.querySelectorAll('.panorama-option img')) {
        const offset = image.getBoundingClientRect().left - bounds('#landscape-label').left;
        if (Math.abs(offset) > 1) misaligned.push(['panorama', offset]);
      }
    }
    if (dialog.id === 'shower-editor') {
      const track = bounds('#zhr-slider');
      checkText(dialog.querySelector('#zhr-slider-scale > :first-child'), track.left);
      checkText(dialog.querySelector('#zhr-slider-scale > :last-child'), track.right, 'right');
    }
    const editing = ['peak-map', 'night-time', 'shower-editor'].includes(dialog.id);
    const done = dialog.querySelector('.edit-done.action-button-primary')?.getBoundingClientRect();
    const cancel = dialog.querySelector('.edit-cancel')?.getBoundingClientRect();
    const correctAction = editing ? !close && cancel && done &&
      [cancel, done].every(b => b.height >= 44 && b.width >= 72 && b.bottom <= bottom && b.left >= x && b.right <= right) &&
      cancel.right + 8 <= done.left && Math.abs(cancel.top - done.top) < 1 : !!close;
    const map = dialog.querySelector('.world-map')?.getBoundingClientRect();
    const search = dialog.querySelector('#map-search')?.getBoundingClientRect();
    const mapSearchFits = !map || (sliderOnly ? search.width === 0 && dialog.querySelector('#map-search').disabled :
      Math.abs(search.left - map.left) <= 1 && Math.abs(search.width - map.width) <= 1 && map.top - search.bottom >= 5);
    const fields = dialog.querySelector('.shower-editor-form .dialog-scroll');
    const controls = fields ? [...fields.querySelectorAll('input, .shower-value-readout')]
      .filter(control => control.getClientRects().length).map(control => control.getBoundingClientRect()) : [];
    const fieldsRect = fields?.getBoundingClientRect();
    const editorFits = fields && fields.scrollHeight <= fields.clientHeight + 1 &&
      controls.length === 4 && controls.every(rect => rect.top >= fieldsRect.top && rect.bottom <= fieldsRect.bottom + 1);
    const body = dialog.querySelector('.dialog-scroll');
    const bodyRect = body?.getBoundingClientRect();
    const settings = dialog.id === 'sky-controls' ? {
      availableHeight: parseFloat(shell.maxHeight),
      unusedHeight: parseFloat(shell.maxHeight) - (bottom - y),
      scroll: body.scrollHeight - body.clientHeight,
      sectionPadding: parseFloat(getComputedStyle(dialog.querySelector('.settings-light')).paddingTop),
      optionGap: parseFloat(getComputedStyle(dialog.querySelector('.panorama-options')).rowGap),
    } : null;
    const keyControls = {
      'sky-controls': '#toggle-constellations, #bortle-range, .panorama-option, #language-options button',
      'night-time': '#night-range, #night-curve-source, #night-zoom, #night-targets button',
      'share-menu': '.share-choice',
    }[dialog.id];
    const controlsToCheck = keyControls ? [...dialog.querySelectorAll(keyControls)] : [];
    const clippedControls = controlsToCheck.filter(control => {
      if (!control.getClientRects().length) return false;
      const bounds = control.getBoundingClientRect();
      return bounds.top < bodyRect.top || bounds.bottom > bodyRect.bottom + 1 ||
        bounds.left < bodyRect.left || bounds.right > bodyRect.right;
    }).map(control => [control.id || control.className, control.getBoundingClientRect().toJSON()]);
    const topInset = parseFloat(shell.getPropertyValue('--safe-top')) || 0;
    const numberFields = fields ? [...fields.querySelectorAll('.shower-field:not([hidden]) input[type=number]')] : [];
    const compactFields = numberFields.every(input => sliderOnly
      ? input.disabled && input.getClientRects().length === 0
      : !input.disabled && input.offsetWidth <= 104 && input.offsetHeight <= 40 &&
        input.offsetWidth === numberFields[0].offsetWidth);
    const tallSheet = !sliderOnly || !['peak-map', 'night-time'].includes(dialog.id) ||
      y <= topInset + 20;
    return { x, y, right, bottom, settings, overflow: dialog.scrollWidth > dialog.clientWidth + 1, tallSheet, compactFields,
      toolbarTop: dialog.matches('#sky-controls, #share-menu, #info-menu') ? y : null,
      mapHeight: map?.height, mapWidth: map?.width, editorFits,
      mapSearchFits,
      clippedControls, headerStyle, panelStyle, misaligned, footerAligned, closeTarget, correctAction };
  })()`);
  assert(layout.x >= 0 && layout.y >= 0 && layout.right <= width && layout.bottom <= height && !layout.overflow,
    JSON.stringify({ button, ...layout }));
  assert(layout.tallSheet, JSON.stringify({ button, ...layout }));
  if (layout.settings) {
    const { scroll, availableHeight, unusedHeight, sectionPadding, optionGap } = layout.settings;
    assert(scroll <= 1, JSON.stringify(layout.settings));
    if (width === 300 && availableHeight >= 520) {
      assert(unusedHeight < 40 && sectionPadding >= 12 && optionGap >= 6, JSON.stringify(layout.settings));
    }
  }
  if (button === 'open-peak-map') {
    assert(layout.mapHeight >= minimumMapHeight && Math.abs(layout.mapWidth - 2 * layout.mapHeight) <= 1 &&
      layout.mapSearchFits, JSON.stringify(layout));
  }
  if (button === 'open-shower-editor') {
    assert(layout.editorFits && layout.compactFields, JSON.stringify(layout));
  }
  assert.equal(layout.clippedControls.length, 0, JSON.stringify({ button, ...layout }));
  assert.deepEqual(layout.misaligned, [], button);
  assert(layout.footerAligned, button);
  if (layout.closeTarget) {
    const { width, height, top, right, centered, corners } = layout.closeTarget;
    assert(width >= 44 && height >= 44 && top >= 0 && top <= 24 && right >= 0 && right <= 24 &&
      centered && corners, JSON.stringify({ button, ...layout.closeTarget }));
  }
  assert(layout.correctAction, button);
  await evaluate("document.querySelector('dialog[open] :is(.dialog-close, .edit-cancel)').click()");
  assert(await evaluate("!document.querySelector('dialog[open]')"), button);
  return { style: [layout.headerStyle, layout.panelStyle],
    toolbarTop: layout.toolbarTop };
}

export async function checkShowerList({ evaluate, waitFor }) {
  await evaluate("document.getElementById('open-showers').click()");
  const result = await evaluate(`(() => {
    const menu = document.getElementById('shower-menu');
    const nav = document.getElementById('shower-groups');
    const list = document.getElementById('shower-options');
    const frame = () => [menu, menu.querySelector('header'), nav, ...nav.children, list, menu.querySelector('footer')]
      .map(element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x, y, width, height];
      });
    const original = JSON.stringify(frame());
    const starts = [];
    for (const button of nav.children) {
      button.click();
      const section = document.getElementById(button.getAttribute('aria-controls'));
      const bounds = list.getBoundingClientRect();
      const heading = section.querySelector('h3').getBoundingClientRect();
      const first = section.querySelector('button').getBoundingClientRect();
      if (heading.top < bounds.top - 1 || first.bottom > bounds.bottom + 1) return 'clipped destination';
      if (nav.querySelector('[aria-current="location"]') !== button) return 'wrong shortcut';
      if ([...list.children].some(group => !group.offsetHeight)) return 'hidden category';
      if (JSON.stringify(frame()) !== original) return 'picker moved';
      starts.push(list.scrollTop);
    }
    return starts;
  })()`);
  assert(Array.isArray(result) && result[0] === 0 && result[2] > result[1] && result[1] > 0, JSON.stringify(result));
  for (const i of [1, 0, 2]) {
    await evaluate(`document.getElementById('shower-options').scrollTop = ${result[i]}`);
    await waitFor(`document.getElementById('shower-groups').children[${i}].hasAttribute('aria-current')`);
  }
  await evaluate("document.getElementById('shower-menu').close()");
}

export async function checkPresetPanels(session, width, height) {
  const { evaluate, waitFor } = session;
  const presets = await evaluate("[...document.querySelectorAll('.shower-option')].map(button => button.dataset.preset)");
  assert(presets.length);
  for (const preset of presets) {
    await evaluate("document.getElementById('open-showers').click()");
    assert(await evaluate(`(() => {
      const list = document.getElementById('shower-options');
      const bounds = list.getBoundingClientRect();
      const current = list.querySelector('[aria-current]');
      const shortcut = document.querySelector('#shower-groups [aria-current]');
      if (shortcut.getAttribute('aria-controls') !== current.parentElement.id) return false;
      const active = current.getBoundingClientRect();
      return active.top >= bounds.top - 1 && active.bottom <= bounds.bottom + 1;
    })()`), 'The selected shower should open fully in view');
    await evaluate(`document.querySelector('.shower-option[data-preset="${preset}"]').click()`);
    await waitFor(`new URLSearchParams(location.hash.slice(1)).get('shower') === '${preset}'`);
    await checkMainControls(session, width, height);
    for (const button of ['open-peak-map', 'open-night-time', 'open-shower-editor']) {
      await checkDialog(session, button, width, height);
    }
  }
}

export async function checkLargeText(session, width, height, buttons) {
  const { send, evaluate, waitFor } = session;
  const insets = width > height ? { left: 44, right: 44, bottom: 21 } : { top: 47, bottom: 34 };
  await send('Emulation.setSafeAreaInsetsOverride', { insets });
  // Stress the layout at 125% and 200% of the app baseline independently
  // of the font preference in the browser running this test.
  await evaluate("document.documentElement.style.fontSize = '20px'");
  try {
    await checkMainControls(session, width, height);
    for (const button of buttons) {
      await evaluate(`document.getElementById('${button}').click()`);
      if (button === 'open-info') await waitFor("!document.getElementById('info-index').hidden");
      if (button === 'open-peak-map') await waitFor(mapReady);
      const problems = await evaluate(`(() => {
        const dialog = document.querySelector('dialog[open]');
        const issues = [];
        for (const label of dialog.querySelectorAll('#shower-menu-title, .shower-groups button')) {
          const range = document.createRange();
          range.selectNodeContents(label);
          if (range.getClientRects().length !== 1 || label.scrollWidth > label.clientWidth + 1) {
            issues.push(label.textContent);
          }
        }
        for (const area of dialog.querySelectorAll('[data-touch-scroll]')) {
          if (!area.clientHeight) continue;
          if (area.scrollWidth > area.clientWidth + 1) issues.push('horizontal overflow');
          area.scrollTop = area.scrollHeight;
          if (area.scrollTop + area.clientHeight < area.scrollHeight - 1) issues.push('unreachable bottom');
          area.scrollTop = 0;
        }
        const box = dialog.getBoundingClientRect();
        if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight) issues.push('bounds');
        dialog.querySelector('.edit-cancel, .dialog-close').click();
        return issues;
      })()`);
      assert.deepEqual(problems, [], button + ' at 125%');
    }
    if (width < height) {
      // Exercise both forecast badges, both editable metrics and the Reset action together.
      await evaluate(`document.getElementById('open-showers').click();
        document.querySelector('.shower-option[data-preset="leonids-2034-nov19"]').click();
        document.getElementById('open-shower-editor').click();
        for (const [id, value] of [['zhr', '200000'], ['population', '2.1357']]) {
          const input = document.getElementById(id);
          input.value = value;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
        document.querySelector('#shower-editor .edit-done').click();
        document.documentElement.style.fontSize = '32px';`);
      await checkMainControls(session, width, height);
      assert(await evaluate(`!document.getElementById('reset-preset').hidden &&
        document.querySelector('.sky-meta').getBoundingClientRect().bottom <
          document.querySelector('.stage-bottom').getBoundingClientRect().top &&
        [...document.querySelectorAll('.stage-bottom span:not(.sr-only), .stage-bottom button')]
          .every(el => !el.clientWidth || el.scrollWidth <= el.clientWidth + 1)`),
        'Enlarged shower values must stay visible and clear of the date');
    }
  } finally {
    await evaluate("document.documentElement.style.removeProperty('font-size')");
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
}

export async function checkSafeAreaLayout(session, width, height, language) {
  const { send, evaluate, waitFor, openView } = session;
  await openView(width, height, language, 'leonids-2001');
  const landscape = width > height;
  const insets = landscape ? { left: 44, right: 44, bottom: 21 } : { top: 24, bottom: 20 };
  await waitFor("document.getElementById('startup-screen').hidden");
  const dockGap = () => evaluate("innerHeight - document.querySelector('.stage-bottom').getBoundingClientRect().bottom");
  const normalDockGap = await dockGap();
  await send('Emulation.setSafeAreaInsetsOverride', { insets });
  try {
    assert(Math.abs(await dockGap() - Math.max(normalDockGap, insets.bottom)) < 0.5);
    await evaluate(`document.getElementById('open-shower-editor').click();
      const zhr = document.getElementById('zhr');
      zhr.value = '200000';
      zhr.dispatchEvent(new Event('input', { bubbles: true }));
    zhr.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#shower-editor .edit-done').click();`);
    assert(await evaluate("!document.getElementById('reset-preset').hidden"));
    await checkMainControls(session, width, height);
    const buttons = ['open-shower-editor', 'open-night-time', 'open-peak-map', 'open-sky-controls'];
    for (const button of buttons) {
      await checkDialog(session, button, width, height, landscape ? 80 : 100);
    }
    if (landscape) {
      for (const trigger of ['open-showers', 'open-peak-map', 'open-night-time', 'open-shower-editor',
        'open-meteor-diagnostics', 'open-sky-controls', 'open-share', 'open-info']) {
        const gap = await evaluate(`(() => {
          const button = document.getElementById('${trigger}');
          button.click();
          const dialog = document.getElementById(button.getAttribute('aria-controls'));
          const { top, bottom } = dialog.getBoundingClientRect();
          // Top-anchored panels can stop above their height limit when their contents fit.
          const safeGap = dialog.classList.contains('toolbar-popup')
            ? innerHeight - top - parseFloat(getComputedStyle(dialog).maxHeight)
            : innerHeight - bottom;
          dialog.querySelector('.edit-cancel, .dialog-close').click();
          return safeGap;
        })()`);
        assert(Math.abs(gap - insets.bottom) < 0.5, `${trigger}: expected ${insets.bottom}px, received ${gap}px`);
      }
    }
  } finally {
    await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
}
