// SPDX-License-Identifier: AGPL-3.0-only
export const siteHighlightMs = 2500;

// Only transient feedback belongs here. The dock owns the live field estimate.
export function setupViewerNotices(stage, note, location) {
  let timeout;
  let overlay;

  function clear() {
    clearTimeout(timeout);
    overlay?.remove();
    overlay = undefined;
    note.classList.remove('site-change');
    location.classList.remove('site-change');
    if (note.textContent) note.textContent = '';
  }

  // A dismissed sheet must reopen with its own heading, even if the
  // transient message would have lasted longer.
  stage.addEventListener('close', event => {
    if (!event.target.open && overlay && event.target.contains(overlay)) clear();
  }, true);

  function show(message, duration = 3500) {
    clear();
    // A modal makes the dock inert. Keep the message in the active
    // surface without moving focus, shifting controls or ending an edit.
    const panel = document.activeElement?.closest('dialog[open]') ??
      stage.querySelector('dialog[open], #radiant-picker:not([hidden])');
    if (panel) {
      const header = panel.querySelector('.dialog-header');
      overlay = note.cloneNode(false);
      overlay.removeAttribute('id');
      const host = header?.offsetHeight ? header : panel;
      host.append(overlay);
    }
    (overlay ?? note).textContent = message;
    timeout = setTimeout(clear, duration);
  }

  function showSite(message) {
    show(message, siteHighlightMs);
    note.classList.add('site-change');
    location.classList.add('site-change');
  }

  return { clear, show, showSite };
}
