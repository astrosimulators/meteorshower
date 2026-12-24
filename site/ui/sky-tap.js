// SPDX-License-Identifier: AGPL-3.0-only
// A drag that returns to its origin and a pinch both invalidate a sky tap.
export function bindSkyTap(canvas, enabled, onTap, pressTarget) {
  let skyTap;
  // Match the pan threshold in engine/src/utils/gesture.c. Once the sky
  // starts to move, lifting the pointer must never also activate a control.
  const tapSlop = 6;
  const withinTap = point => Math.hypot(point.clientX - skyTap.x, point.clientY - skyTap.y) <= tapSlop;

  function clearTap() {
    skyTap?.target?.removeAttribute('data-pressed');
    skyTap = undefined;
  }

  function finishTap(point) {
    const tapped = withinTap(point);
    clearTap();
    if (tapped && enabled()) onTap(point);
  }

  canvas.addEventListener('pointerdown', event => {
    clearTap();
    if (!enabled() || !event.isPrimary || event.button !== 0) return;
    const target = pressTarget?.(event);
    target?.setAttribute('data-pressed', '');
    skyTap = { pointer: event.pointerId, x: event.clientX, y: event.clientY, target };
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === skyTap?.pointer && !withinTap(event)) clearTap();
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId === skyTap?.pointer) finishTap(event);
  });
  window.addEventListener('blur', clearTap);
  for (const type of ['pointercancel', 'pointerleave']) {
    canvas.addEventListener(type, event => {
      if (event.pointerId === skyTap?.pointer) clearTap();
    });
  }
}
