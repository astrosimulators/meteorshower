// SPDX-License-Identifier: AGPL-3.0-only

// Escape dismisses a view in the current input mode. It can return focus
// to a pointer-clicked button without starting keyboard navigation.
const keyboardKeys = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Enter', ' ']);
const editField = ':is(input:not([type="range"]):not([type="radio"]), textarea)';

export function setupViewerInput(stage) {
  const documentRoot = stage.ownerDocument;
  const pointerOptions = { capture: true, passive: true };
  function usePointer() {
    delete stage.dataset.input;
    documentRoot.removeEventListener('pointermove', usePointer, pointerOptions);
  }
  documentRoot.addEventListener('pointerdown', usePointer, pointerOptions);
  documentRoot.addEventListener('keydown', event => {
    if (stage.dataset.input === 'keyboard') return;
    // Keys used to edit a tapped field do not switch the rest of the UI to keyboard mode.
    if (keyboardKeys.has(event.key) && (event.key === 'Tab' || !event.target.matches?.(editField))
        && !event.altKey && !event.ctrlKey && !event.metaKey) {
      stage.dataset.input = 'keyboard';
      // Stop painting keyboard focus on the first pointer movement. Keep
      // the actual focus and avoid tracking movement during ordinary pans.
      documentRoot.addEventListener('pointermove', usePointer, pointerOptions);
    }
  }, { capture: true });
}
