// SPDX-License-Identifier: AGPL-3.0-only

// Acknowledge work immediately to assistive technology. Only replace a
// visible label if the wait lasts long enough to read as a delay.
function delayedFeedback(show) {
  const timer = setTimeout(show, 200);
  return () => clearTimeout(timer);
}

// One action in a group can be pending. Repainting the same selection
// leaves its timer running. Both labels occupy the same grid cell.
export function createPendingButton() {
  let current;
  let cancel;
  return button => {
    if (current === button) return;
    if (current) {
      cancel();
      current.removeAttribute('aria-busy');
      showProgress(current, false);
    }
    current = button;
    if (button) {
      button.ariaBusy = 'true';
      cancel = delayedFeedback(() => showProgress(button, true));
    }
  };
}

function showProgress(button, busy) {
  const [label, progress] = button.querySelector('.dialog-stack').children;
  label.inert = busy;
  progress.inert = !busy;
}
