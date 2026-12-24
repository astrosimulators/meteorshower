// SPDX-License-Identifier: AGPL-3.0-only
import { setupDialogViewport } from './dialog-viewport.js';

// Install the common header before localization, including dialogs whose
// controls depend on the sky engine and are bound later in startup.
export function setupDialogs(stage) {
  const template = stage.querySelector('#dialog-close');
  for (const dialog of stage.querySelectorAll(':scope > dialog')) {
    const actions = dialog.querySelector('.edit-actions');
    if (actions) {
      actions.append(stage.querySelector('#dialog-choices').content.cloneNode(true));
      continue;
    }
    const close = template.content.firstElementChild.cloneNode(true);
    close.addEventListener('click', () => dialog.close());
    dialog.querySelector('.dialog-header').append(close);
  }
  setupDialogViewport(stage);
}

function dismissOnBackdrop(dialog, dismiss) {
  function onBackdrop(event) {
    if (event.target !== dialog) return false;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom;
  }
  // A drag starting inside and ending outside also clicks the dialog.
  let startedOutside = false;
  dialog.addEventListener('pointerdown', event => {
    startedOutside = event.isPrimary && event.button === 0 && onBackdrop(event);
  }, { capture: true });
  dialog.addEventListener('click', event => {
    if (startedOutside && onBackdrop(event)) dismiss();
    startedOutside = false;
  });
}

export function bindDialog(triggers, dialog, { beforeOpen, afterOpen, initialFocus, afterClose, dismiss = () => dialog.close() } = {}) {
  let opener;
  dismissOnBackdrop(dialog, dismiss);
  dialog.addEventListener('keydown', event => {
    // Chrome can put two modal dialogs in the same close-watcher group.
    if (event.key !== 'Escape' || !opener?.closest('dialog[open]')) return;
    event.preventDefault();
    dialog.close();
  });
  function open(trigger = opener, parent = null) {
    if (dialog.open) return false;
    const openDialogs = [...dialog.parentElement.querySelectorAll('dialog[open]')];
    if (openDialogs.some(current => current !== parent)) return false;
    if (opener && opener !== trigger) opener.setAttribute('aria-expanded', 'false');
    opener = trigger;
    beforeOpen?.(trigger);
    // Taps can activate a button without focusing it. Give showModal the
    // correct return target before it remembers the previously focused node.
    trigger?.focus({ preventScroll: true });
    dialog.showModal();
    trigger?.setAttribute('aria-expanded', 'true');
    initialFocus?.focus({ preventScroll: true });
    afterOpen?.(trigger);
    return true;
  }
  for (const trigger of [triggers].flat()) trigger.addEventListener('click', () => open(trigger));
  dialog.addEventListener('close', () => {
    // Ignore a queued close event if the panel has already reopened.
    if (dialog.open) return;
    opener?.setAttribute('aria-expanded', 'false');
    const { activeElement, body: documentBody } = dialog.ownerDocument;
    if (opener?.closest('dialog[open]') || activeElement === documentBody || dialog.contains(activeElement)) {
      opener?.focus({ preventScroll: true });
    }
    afterClose?.();
  });
  return open;
}

// All live editors share a single save boundary. Native close events are
// queued, so settle explicit actions immediately, including backdrop taps.
export function createLiveEditors(begin, finish) {
  let active;
  let resume;

  function settle(accept = false) {
    if (!active) return;
    const dialog = active;
    active = resume = undefined;
    dialog.close();
    finish(accept);
  }

  function bind(trigger, dialog, options) {
    const done = dialog.querySelector('.edit-done');
    const form = dialog.querySelector('form');
    const open = bindDialog(trigger, dialog, {
      ...options,
      dismiss: () => settle(),
      beforeOpen() {
        if (active && !resume) settle();
        if (!active) begin();
        active = dialog;
        resume = undefined;
        options.beforeOpen();
      },
      afterClose() {
        if (active === dialog && !resume) settle();
        options.afterClose?.();
      },
    });
    dialog.querySelector('.edit-cancel').addEventListener('click', () => settle());
    done.addEventListener('click', () => {
      if (!form || form.reportValidity()) settle(true);
    });
    form?.addEventListener('submit', event => {
      event.preventDefault();
      done.click();
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      settle();
    });
    // A sky pick is part of the same edit even though it needs the canvas.
    return function suspend() {
      resume = open;
      dialog.close();
    };
  }

  return { bind, cancel: () => settle(), resume: () => resume?.() };
}

export function bindToolbarPopup(triggers, dialog, beforeOpen) {
  const body = dialog.querySelector('[data-touch-scroll]');
  return bindDialog(triggers, dialog, {
    beforeOpen,
    initialFocus: dialog.querySelector('h2'),
    afterOpen() { body.scrollTop = 0; },
  });
}
