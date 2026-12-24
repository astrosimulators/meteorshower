// SPDX-License-Identifier: AGPL-3.0-only
import { fraction, labelPositions } from './timeline-window.js';
import { universalTimeLabel } from '../sky/observing.js';
import { peakName } from './planning-format.js';

export function setupPeakTargets(strip, local) {
  let visible = [];
  let width = 0;
  let spacing = 48;
  const buttons = new Map();
  function layout() {
    if (!width || !visible.length) return;
    const centers = labelPositions(visible.map(item => item.position), width, spacing);
    visible.forEach(({ button, position }, index) => {
      button.style.left = centers[index] + 'px';
      button.style.setProperty('--tick-offset', (position * width - centers[index]) + 'px');
    });
  }
  new ResizeObserver(([entry]) => {
    width = entry.contentRect.width;
    spacing = 3.75 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    layout();
  }).observe(strip);

  return (peaks, range, primary) => {
    visible = [];
    for (const [time, button] of buttons) {
      if (!peaks.some(peak => peak.date.getTime() === time)) {
        buttons.delete(time);
        button.remove();
      }
    }
    for (const [index, { date, reason }] of peaks.entries()) {
      const time = date.getTime();
      let button = buttons.get(time);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.peak = time;
        buttons.set(time, button);
        strip.append(button);
      }
      button.hidden = time < range.start || time > range.end;
      const name = peaks.length > 1 ? peakName(index, local) : local('Peak', '峰值');
      const stamp = date.toISOString().slice(0, 16).replace('T', ' ');
      button.toggleAttribute('data-primary', time === primary);
      button.title = [name, stamp + ' ' + universalTimeLabel(date), reason].filter(Boolean).join(' · ');
      button.setAttribute('aria-label', button.title);
      if (button.textContent !== name) button.textContent = name;
      if (!button.hidden) visible.push({ button, position: fraction(range, time) });
    }
    layout();
  };
}
