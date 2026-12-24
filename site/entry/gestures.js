// SPDX-License-Identifier: AGPL-3.0-only
// Install before first paint, even if the viewer modules never load.
(() => {
  const scrollSurface = '[data-touch-scroll]';
  const fixedButton = 'button:not([data-touch-row])';
  const disabled = ':disabled, [aria-disabled="true"]';
  const textTargets = 'input, textarea, [data-selectable]';
  const nativeTargets = `a, select, label, summary, [role="option"], ${textTargets}, ${scrollSurface}`;
  const activeCapture = { capture: true, passive: false };
  const tapSlop = 8;
  const gestureSlop = 4;
  const scrollEpsilon = 1;

  function scrollOwner(target) {
    for (let surface = target.closest?.(scrollSurface); surface;
      surface = surface.parentElement?.closest(scrollSurface)) {
      if (surface.scrollHeight - surface.clientHeight > scrollEpsilon) return surface;
    }
    return null;
  }

  function canScroll(owner, delta) {
    if (!owner || !delta) return false;
    const { scrollTop, scrollHeight, clientHeight } = owner;
    return delta < 0 ? scrollTop > scrollEpsilon : scrollTop + clientHeight < scrollHeight - scrollEpsilon;
  }

  function consumesTextDrag(target) {
    return target === document.activeElement && target.selectionStart != null &&
      target.selectionStart !== target.selectionEnd;
  }

  const cancel = event => {
    if (event.cancelable) event.preventDefault();
  };

  function withinTap(gesture, point) {
    return Math.hypot(point.clientX - gesture.x, point.clientY - gesture.y) <= tapSlop;
  }

  let gesture;
  // Preventing the native click can also suppress :active. Paint the
  // current tap only, independently of which controls keep native clicks.
  function releasePress() {
    if (!gesture?.pressed) return;
    gesture.pressed.removeAttribute('data-pressed');
    gesture.pressed = null;
  }

  function endGesture() {
    releasePress();
    gesture = null;
  }

  document.addEventListener('touchstart', event => {
    endGesture();
    if (event.defaultPrevented) return;
    if (event.touches.length !== 1) {
      cancel(event);
      return;
    }
    const target = event.target;
    const button = target.closest?.(fixedButton);
    // Claim fixed actions on contact, before a web view can interpret the
    // press as a swipe or smart zoom. Scrollable rows keep native clicks.
    if (button) {
      cancel(event);
      if (!event.defaultPrevented || button.matches(disabled)) return;
    } else if (!target.closest?.(nativeTargets) && !target.matches?.('dialog')) {
      // Sky gestures use Pointer Events. Empty margins need no default action.
      cancel(event);
      return;
    }
    const pressed = button ?? target.closest?.('button, summary, [role="option"], a.action-button');
    if (pressed && !pressed.matches(disabled)) pressed.setAttribute('data-pressed', '');
    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, lastY: touch.clientY,
      target, button, pressed, scroller: undefined };
  }, activeCapture);

  document.addEventListener('touchmove', event => {
    // The whole document belongs to the viewer, including letterboxing and
    // modal backdrops. Only a vertical drag inside a scroll surface may pan.
    if (event.defaultPrevented) {
      endGesture();
      return;
    }
    const touch = event.touches[0];
    if (!gesture || event.touches.length !== 1 || touch.identifier !== gesture.id) {
      endGesture();
      cancel(event);
      return;
    }
    if (gesture.button) {
      if (!withinTap(gesture, touch)) endGesture();
      cancel(event);
      return;
    }
    const { target } = gesture;
    // Canceling touchmove on an active native slider also stops the thumb
    // in Chromium. Its touch-action rule keeps the drag off the viewport.
    if (target.matches?.('input[type="range"]:enabled') || consumesTextDrag(target)) return;
    const dx = Math.abs(touch.clientX - gesture.x);
    const dy = Math.abs(touch.clientY - gesture.y);
    // Keep small finger movements eligible for a tap. A swipe can start
    // with vertical drift, so don't permanently grant the first axis.
    if (gesture.scroller === undefined && Math.max(dx, dy) < gestureSlop) return;
    releasePress();
    if (dx >= dy) {
      endGesture();
      cancel(event);
      return;
    }
    if (gesture.scroller === undefined) gesture.scroller = scrollOwner(target);
    const delta = gesture.lastY - touch.clientY;
    gesture.lastY = touch.clientY;
    if (!canScroll(gesture.scroller, delta)) cancel(event);
  }, activeCapture);

  document.addEventListener('touchcancel', endGesture, { capture: true, passive: true });
  window.addEventListener('blur', endGesture);
  document.addEventListener('touchend', event => {
    const tap = gesture;
    endGesture();
    // A canceled start suppresses the browser's compatibility click. Activate
    // once on release, only if the same enabled button is still under the finger.
    if (!tap?.button || event.touches.length || event.defaultPrevented) return;
    cancel(event);
    const end = event.changedTouches[0];
    if (!end || end.identifier !== tap.id || !withinTap(tap, end)) return;
    const { button } = tap;
    if (button.matches(disabled) || !button.contains(document.elementFromPoint(end.clientX, end.clientY))) return;
    // A bare .click() reports detail 0, which is reserved for non-pointer
    // activation by controls that move focus for keyboard users.
    button.dispatchEvent(new PointerEvent('click', {
      bubbles: true, cancelable: true, composed: true, view: window, detail: 1,
      pointerType: 'touch', isPrimary: true, clientX: end.clientX, clientY: end.clientY,
      screenX: end.screenX, screenY: end.screenY,
    }));
  }, activeCapture);

  document.addEventListener('wheel', event => {
    // The sky canvas handles its own wheel zoom before the event reaches us.
    if (event.defaultPrevented) return;
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        !canScroll(scrollOwner(event.target), event.deltaY)) cancel(event);
  }, { passive: false });

  // Preserve native double-click selection in editable and reference text.
  document.addEventListener('dblclick', event => {
    if (!event.target.closest?.(textTargets)) cancel(event);
  }, activeCapture);

  // WebKit can issue a separate page-zoom event for a pinch.
  for (const type of ['gesturestart', 'gesturechange']) {
    document.addEventListener(type, cancel, activeCapture);
  }
})();
