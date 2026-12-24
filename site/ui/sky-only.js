// SPDX-License-Identifier: AGPL-3.0-only
import { bindSkyTap } from './sky-tap.js';

const hintKey = 'meteor-planetarium-sky-only-hint';

export function setupSkyOnly({ stage, canvas, byId, local }) {
  const hide = byId('hide-controls');
  const show = byId('show-controls');
  const hint = byId('sky-only-hint');
  const active = () => stage.classList.contains('is-sky-only');
  let hintEvents;

  function dismissHint() {
    hint.hidden = true;
    hintEvents?.abort();
    hintEvents = undefined;
  }

  function showHint(event) {
    try {
      if (localStorage.getItem(hintKey)) return;
      localStorage.setItem(hintKey, '1');
    } catch {
      // The once-only click listener still limits the hint to this page visit.
    }
    const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
    hint.textContent = touch
      ? local('Tap the sky to show controls', '轻点天空显示控件')
      : local('Click the sky or press Esc to show controls', '点击天空或按 Esc 显示控件');
    hint.hidden = false;
    hintEvents = new AbortController();
    const options = { signal: hintEvents.signal, passive: true };
    hint.addEventListener('animationend', dismissHint, options);
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      canvas.addEventListener(type, dismissHint, options);
    }
  }

  function setSkyOnly(enabled) {
    if (!enabled) dismissHint();
    stage.classList.toggle('is-sky-only', enabled);
    show.hidden = !enabled;
    const target = enabled ? canvas : hide;
    target.focus({ preventScroll: true });
  }

  const restore = () => setSkyOnly(false);
  hide.addEventListener('click', () => setSkyOnly(true));
  hide.addEventListener('click', showHint, { once: true });
  show.addEventListener('click', restore);
  document.addEventListener('keydown', event => {
    if (!active() || event.key !== 'Escape') return;
    event.preventDefault();
    restore();
  });

  // A pan or pinch can end with a browser click. Only the tap recognizer
  // handles pointers. Assistive activation can arrive without a pointer.
  bindSkyTap(canvas, active, restore);
  canvas.addEventListener('click', event => {
    if (active() && event.detail === 0) restore();
  });

  return {
    get active() { return active(); },
    restore,
    setEnabled(enabled) {
      hide.disabled = !enabled;
      if (!enabled && active()) restore();
    },
  };
}
