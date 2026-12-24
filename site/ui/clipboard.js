// SPDX-License-Identifier: AGPL-3.0-only
import { createPendingButton } from './pending-feedback.js';

// A dialog has one clipboard and one result, even when it offers several
// kinds of link. Keep focus and dismissal available during a permission prompt.
export function createDialogCopy(dialog, field, actions) {
  const setPending = createPendingButton();
  let request;

  function reset() {
    if (!request) return;
    request = undefined;
    setPending();
    for (const action of actions) action.removeAttribute('aria-disabled');
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) reset();
  });

  return {
    reset,
    async write(action, prepareText) {
      if (request || !dialog.open) return;
      const text = prepareText();
      if (navigator.clipboard?.writeText) {
        for (const control of actions) control.ariaDisabled = 'true';
        setPending(action);
        let copied = false;
        const token = {};
        request = token;
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          // Clipboard access can be denied even in a secure context.
        }
        // A late permission result must never act on a reopened dialog.
        if (request !== token || !dialog.open) return;
        reset();
        if (copied) return true;
      }

      // On a plain HTTP LAN, attempt the copy during the original tap.
      // If browser policy blocks it, leave the text selected for manual copy.
      field.value = text;
      field.hidden = false;
      field.focus({ preventScroll: true });
      field.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      }
    },
  };
}
