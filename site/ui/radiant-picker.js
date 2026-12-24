// SPDX-License-Identifier: AGPL-3.0-only
import { altitudeOf } from '../sky/observing-conditions.js';
import { hiddenRadiantHint } from './planning-format.js';
import { bindSkyTap } from './sky-tap.js';

export function setupRadiantPicker({ byId, local, overlay, enabled, hasDraft,
  locate, projectOnSky, pan, pick, begin, finish }) {
  const stage = byId('stage');
  const canvas = byId('stel-canvas');
  const panel = byId('radiant-picker');
  const help = byId('radiant-help');
  const confirm = byId('set-radiant');
  const cancel = byId('cancel-radiant');
  let selection;

  function describeOriginal() {
    const target = locate();
    help.textContent = target.blocked
      ? hiddenRadiantHint(target.radiant, target.blocked, local)
      : local('Tap the sky to move the radiant.', '点选天空中的新位置来移动辐射点。');
    return target;
  }

  function revealOriginal() {
    const target = describeOriginal();
    if (!target.blocked && !overlay.hasEditingRoom(projectOnSky(target.radiant))) {
      const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      selection.stopPan = pan(target.observed, instant ? 0 : 0.4);
    }
  }

  // Hand control back to the user on the first gesture during automatic panning.
  function takeControl() {
    if (!selection || selection.interacted) return;
    selection.interacted = true;
    selection.stopPan?.();
  }
  for (const type of ['pointerdown', 'wheel']) {
    canvas.addEventListener(type, takeControl, { capture: true, passive: true });
  }

  function start(create) {
    if (selection) return;
    begin();
    selection = { create };
    stage.classList.add('is-placing');
    panel.hidden = false;
    confirm.disabled = true;
    canvas.setAttribute('aria-describedby', help.id);
    canvas.focus({ preventScroll: true });
    if (create) help.textContent = local('Tap the sky where meteors should appear to come from.', '点选天空中的位置，流星将从这里向外辐射。');
    else revealOriginal();
  }

  function end(accept) {
    if (!selection) return;
    const { create, radiant } = selection;
    selection = undefined;
    canvas.removeAttribute('aria-describedby');
    panel.hidden = true;
    stage.classList.remove('is-placing');
    finish(create, accept ? radiant : null);
    byId(create ? 'open-showers' : 'open-shower-editor').focus({ preventScroll: true });
  }

  function showObstruction(blocked) {
    help.textContent = blocked === 'terrain'
      ? local('Tap clear sky above the landscape.', '请点选未被地景遮挡的天空。')
      : local('Choose a point above the horizon.', '请点选地平线上方的天空。');
  }

  // A landscape can finish loading mid-edit. Recheck the same direction
  // without replaying the automatic pan or allowing a hidden target.
  function refreshTerrain() {
    if (!selection) return;
    if (!selection.radiant) {
      if (!selection.create) describeOriginal();
      return;
    }
    const { blocked } = locate(selection.radiant);
    if (blocked) {
      selection.radiant = undefined;
      confirm.disabled = true;
      showObstruction(blocked);
    }
  }

  function choose(u, v) {
    takeControl();
    const result = pick(u, v);
    // A miss leaves both the last valid marker and its confirmation intact.
    if (result.blocked) {
      if (!selection.radiant) showObstruction(result.blocked);
      return;
    }
    selection.radiant = result.radiant;
    confirm.disabled = false;
    help.textContent = selection.create && hasDraft()
      ? local('Set radiant will replace your saved shower.', '确认后将替换已保存的自定义流星雨。')
      : local('Tap again to move it, or set the radiant.', '可再次点选天空来移动辐射点，或确认位置。');
  }

  // The overlay passes touch and mouse gestures through to the sky. The native
  // button also lets keyboard and assistive technology users activate the pencil.
  const pencil = byId('edit-radiant');
  const pressTarget = event => !selection && overlay.hit(event.offsetX, event.offsetY) ? pencil : null;
  pencil.addEventListener('click', () => {
    if (enabled()) start(false);
  });
  bindSkyTap(canvas, () => Boolean(selection) || enabled(), event => {
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (selection) choose(x / bounds.width, y / bounds.height);
    else if (overlay.hit(x, y)) start(false);
  }, pressTarget);
  document.addEventListener('keydown', event => {
    if (!selection) return;
    if (event.target === canvas && event.defaultPrevented) return takeControl();
    if (event.key === 'Escape') end(false);
    else if (event.target === canvas && ['Enter', ' '].includes(event.key)) choose(0.5, 0.5);
    else return;
    event.preventDefault();
  });
  confirm.addEventListener('click', () => end(true));
  cancel.addEventListener('click', () => end(false));
  return {
    start, refreshTerrain,
    cancel: () => end(false),
    preview(current, project) {
      if (!selection?.radiant) return selection?.create ? null : current;
      const radiant = project(selection.radiant);
      return { radiant, altitude: altitudeOf(radiant) };
    },
  };
}
