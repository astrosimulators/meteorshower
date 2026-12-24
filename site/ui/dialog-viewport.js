// SPDX-License-Identifier: AGPL-3.0-only
const textField = '[data-compact-focus]';
const viewportTolerance = 4;
const rotationSettleMs = 50;
const rotationRecoveryMs = 800;
const minimumKeyboardInset = 32;
const compactEditingHeightRem = 16;

function revealField(field) {
  const scroller = field.closest('[data-touch-scroll]');
  if (!scroller) return;
  const rect = field.getBoundingClientRect();
  const area = scroller.getBoundingClientRect();
  if (rect.bottom > area.bottom) scroller.scrollTop += rect.bottom - area.bottom;
  else if (rect.top < area.top) scroller.scrollTop += rect.top - area.top;
}

export function setupDialogViewport(stage) {
  const { ownerDocument } = stage;
  const view = ownerDocument.defaultView;
  const viewport = view.visualViewport;
  // Only the layout viewport can change which inputs exist. The visual
  // viewport controls keyboard avoidance inside the selected layout.
  const shortLandscape = view.matchMedia('(orientation: landscape) and (max-height: 448px)');
  const textEntries = stage.querySelectorAll(textField);
  let pending = false;
  let editingDialog;
  let rotatingDialog;
  let resumeFocus;
  let stableSince;
  let recoveryTimer;

  function finishRotation(restoreFocus = true) {
    view.clearTimeout(recoveryTimer);
    const focus = restoreFocus && rotatingDialog?.open ? resumeFocus : undefined;
    if (rotatingDialog?.open && (view.scrollX || view.scrollY)) view.scrollTo(0, 0);
    rotatingDialog?.removeAttribute('data-rotation-occluded');
    focus?.focus({ preventScroll: true });
    rotatingDialog = undefined;
    resumeFocus = undefined;
    stableSince = undefined;
  }

  function updateRotation(widthReady, inset) {
    if (!rotatingDialog) return;
    if (!rotatingDialog.open) {
      finishRotation();
      return;
    }
    // WebKit may report a near-zero visual viewport or leave the page panned
    // after the focused control disappears. Wait for the landscape viewport.
    const fullSize = widthReady && Math.abs(view.innerHeight - viewport.height) <= viewportTolerance;
    const pagePanned = Math.abs(view.scrollX) > viewportTolerance || Math.abs(view.scrollY) > viewportTolerance;
    const shifted = pagePanned || Math.abs(viewport.offsetLeft) > viewportTolerance;
    if (fullSize && shifted) view.scrollTo(0, 0);
    if (fullSize && !shifted && inset <= viewportTolerance) {
      const now = view.performance.now();
      stableSince ??= now;
      // Allow queued resize and scroll events to arrive before revealing it.
      if (now - stableSince >= rotationSettleMs) finishRotation();
      else schedule();
    } else {
      stableSince = undefined;
    }
  }

  function keyboardVisible(inset) {
    if (viewport.scale === 1 && inset >= minimumKeyboardInset) return true;
    // Some browsers shrink the layout viewport too, so the inset stays zero.
    const rem = parseFloat(view.getComputedStyle(ownerDocument.documentElement).fontSize);
    return viewport.height < compactEditingHeightRem * rem;
  }

  function update() {
    pending = false;
    const field = ownerDocument.activeElement;
    const dialog = field?.matches(textField) && !field.disabled && field.closest('dialog[open]');
    const widthReady = Math.abs(viewport.width - view.innerWidth) <= viewportTolerance;
    const top = Math.max(0, viewport.offsetTop);
    const bottom = Math.max(0, view.innerHeight - top - viewport.height);
    const inset = top + bottom;
    updateRotation(widthReady, inset);
    const canEdit = !shortLandscape.matches && widthReady && viewport.height > viewportTolerance;
    const occluded = canEdit && viewport.scale === 1 && inset > 1;
    // Retain the dialog through blur until the keyboard actually retracts.
    const keyboardOpen = Boolean(canEdit && (dialog || editingDialog) && keyboardVisible(inset));
    const keyboardChanged = keyboardOpen !== Boolean(editingDialog);
    editingDialog = keyboardOpen ? dialog || editingDialog : undefined;
    if (keyboardChanged) stage.toggleAttribute('data-keyboard-open', keyboardOpen);
    for (const [name, value] of Object.entries({
      '--dialog-viewport-top': occluded && top,
      '--dialog-viewport-bottom': occluded && bottom,
      '--dialog-viewport-height': occluded && view.innerHeight,
    })) {
      if (value) stage.style.setProperty(name, `${value}px`);
      else stage.style.removeProperty(name);
    }
    if (keyboardChanged) stage.dispatchEvent(new Event('dialogkeyboardchange'));
    if (keyboardOpen && dialog) revealField(field);
  }

  function schedule() {
    if (pending) return;
    pending = true;
    view.requestAnimationFrame(update);
  }

  function applyInputMode() {
    const sliderOnly = shortLandscape.matches;
    const field = ownerDocument.activeElement;
    const nextFocus = sliderOnly && field?.dataset.compactFocus;
    if (!sliderOnly && rotatingDialog) finishRotation(false);
    if (sliderOnly && (nextFocus || editingDialog)) {
      rotatingDialog = nextFocus ? field.closest('dialog[open]') : editingDialog;
      if (rotatingDialog) {
        resumeFocus = nextFocus ? ownerDocument.getElementById(nextFocus) : undefined;
        rotatingDialog.setAttribute('data-rotation-occluded', '');
        // A stale viewport notification must never leave a modal hidden.
        recoveryTimer = view.setTimeout(() => finishRotation(false), rotationRecoveryMs);
      }
    }
    if (nextFocus) field.blur();
    stage.toggleAttribute('data-short-landscape', sliderOnly);
    for (const input of textEntries) input.disabled = sliderOnly;
    schedule();
    stage.dispatchEvent(new Event('dialoglayoutchange'));
  }

  applyInputMode();
  shortLandscape.addEventListener('change', applyInputMode);
  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  view.addEventListener('resize', schedule);
  view.addEventListener('scroll', schedule);
  stage.addEventListener('close', schedule, true);
  stage.addEventListener('focusin', schedule);
  stage.addEventListener('focusout', schedule);
}
