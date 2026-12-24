// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';

// The first ResizeObserver delivery positions peak labels before paint.
export const peakPositioned = `[...document.querySelectorAll('#night-targets button:not([hidden])')]
  .every(button => button.style.left !== '')`;
export const bandsReady = "document.getElementById('night-controls').ariaBusy === 'false'";
export const mapReady = "document.querySelector('#peak-map[open] #world-map[aria-busy=false]') !== null";

export function pickMapPoint(evaluate, x, y) {
  return evaluate(`(() => {
    const canvas = document.getElementById('world-map');
    const bounds = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('click', {
      clientX: bounds.left + bounds.width * ${x}, clientY: bounds.top + bounds.height * ${y}, bubbles: true,
    }));
  })()`);
}

export async function checkNightCalendar(evaluate, language, field) {
  const result = await evaluate(`(() => {
    const row = document.getElementById('night-calendar');
    const panel = row.closest('dialog');
    const header = panel.querySelector('.dialog-header');
    const input = row.querySelector(':is(select, input):not([hidden])');
    const shortcut = document.getElementById('calendar-upcoming');
    const label = row.querySelector('label');
    // The select itself can fit while its longest localized option is clipped.
    function yearsFit() {
      const style = getComputedStyle(input);
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;width:max-content';
      for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'fontVariantNumeric', 'letterSpacing']) {
        probe.style[key] = style[key];
      }
      probe.textContent = [...input.options].map(option => option.text).join('\\n');
      row.append(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 0.5;
    }
    const content = panel.querySelector('.map-frame, #night-controls:not([inert]), #night-unavailable:not([hidden])');
    const bounds = row.getBoundingClientRect();
    return {
      first: row.parentElement.firstElementChild === row && header.getBoundingClientRect().bottom <= bounds.top &&
        bounds.bottom <= content.getBoundingClientRect().top && !header.querySelector('input, select'),
      visible: [...row.querySelectorAll('input, select')].filter(node => node.checkVisibility()).map(node => node.id),
      label: label.control === input && label.classList.contains('sr-only') === (input.type === 'date' || !shortcut.inert),
      calendar: input.type === 'date' ? shortcut.hidden : !shortcut.hidden && yearsFit() &&
        input.options.length === 201 && [...input.options].every((opt, i) => opt.value === String(1900 + i)),
      steps: [...row.querySelectorAll(':scope > button')].map(button => button.getAttribute('aria-label')),
    };
  })()`);
  const year = field === 'shower-year';
  const steps = language === 'en' ? (year ? ['Previous year', 'Next year'] : ['Previous night', 'Next night'])
    : (year ? ['上一年', '下一年'] : ['上一晚', '下一晚']);
  assert.deepEqual(result, { first: true, visible: [field], label: true, calendar: true, steps });
}
