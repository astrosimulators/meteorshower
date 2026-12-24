// SPDX-License-Identifier: AGPL-3.0-only
// Synchronous entry point. The viewer consumes this same reload snapshot and locale.
window.meteorStartup = (() => {
  document.getElementById('document-retry')?.remove();
  const reloadViewKey = 'meteor-planetarium-reload-view';

  function viewAddressOnLoad() {
    const current = new URL(window.location.href);
    try {
      const saved = window.sessionStorage.getItem(reloadViewKey);
      window.sessionStorage.removeItem(reloadViewKey);
      if (saved && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        const { address, snapshot } = JSON.parse(saved);
        if (address === current.href) {
          const recovered = new URL(snapshot);
          if (recovered.origin === current.origin && recovered.pathname === current.pathname) return recovered;
        }
      }
    } catch {
      // A shared link opens the same way when storage is disabled.
    }
    return current;
  }

  const chinese = 'zh-CN';
  const storageKey = 'meteor-planetarium-language';
  const isSupported = value => value === 'en' || value === chinese;

  const translatedElements = new WeakMap();
  const translationAttributes = {
    'data-zh': null,
    'data-zh-title': 'title',
    'data-zh-label': 'aria-label',
    'data-zh-content': 'content',
    'data-zh-placeholder': 'placeholder',
  };

  function initialLanguage() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (isSupported(saved)) return saved;
    } catch {
      // Language switching remains available when storage is disabled.
    }
    return /^zh(?:-|$)/i.test(navigator.language) ? chinese : 'en';
  }

  function rememberLanguage(language) {
    try {
      localStorage.setItem(storageKey, language);
    } catch {
      // The current language still works without storage.
    }
  }

  function updatePageLanguage(language) {
    document.documentElement.lang = language;
    for (const [marker, attribute] of Object.entries(translationAttributes)) {
      for (const element of document.querySelectorAll(`[${marker}]`)) {
        if (!translatedElements.has(element)) translatedElements.set(element, {});
        const original = translatedElements.get(element);
        original[marker] ??= attribute ? element.getAttribute(attribute) : element.textContent;
        const text = language === chinese ? element.getAttribute(marker) : original[marker];
        if (attribute) element.setAttribute(attribute, text);
        else element.textContent = text;
      }
    }
  }

  // A recovered reload snapshot can differ from the address in the bar.
  // Keep the original fragment so a navigation during loading takes priority.
  const openingHash = window.location.hash;
  const page = viewAddressOnLoad();
  // Diagnostics is the only local option that travels through a reload.
  const showDiagnostics = page.searchParams.get('diagnostics') === '1';
  page.search = showDiagnostics ? '?diagnostics=1' : '';
  const language = initialLanguage();
  updatePageLanguage(language);
  document.querySelector('.startup-content').hidden = false;

  function offerReload(link, url) {
    link.href = url;
    link.onclick = event => {
      // A fragment-only navigation would reuse the failed renderer.
      event.preventDefault();
      window.history.replaceState(window.history.state, '', url);
      window.location.reload();
    };
    link.hidden = false;
    link.focus({ preventScroll: true });
  }

  // The same deadline covers downloading the module graph and rendering
  // the first usable frame. Retry must work even if app.js never executes.
  // Keep a healthy slow transfer alive after offering manual recovery.
  const offerAfter = 40_000;
  const startupTimeoutMs = 100_000;
  const startup = new AbortController();
  let timer, slowTimer;
  const retry = document.getElementById('startup-retry');
  function showRetry() {
    if (retry.hidden && !startup.signal.aborted) offerReload(retry, page.href);
  }
  function watchStartup() {
    clearTimeout(timer);
    clearTimeout(slowTimer);
    if (document.hidden) return;
    slowTimer = setTimeout(showRetry, offerAfter);
    timer = setTimeout(() => failStartup(Error('Simulator startup timed out'), 'startup-slow'), startupTimeoutMs);
  }
  function scriptError(event) {
    const id = event.target.id;
    if (id === 'viewer-module' || id === 'sky-engine') failStartup(Error('Could not load ' + id));
  }
  function endStartup() {
    retry.hidden = true;
    clearTimeout(timer);
    clearTimeout(slowTimer);
    document.removeEventListener('visibilitychange', watchStartup);
    document.removeEventListener('error', scriptError, true);
  }
  function failStartup(error, message = 'startup-error') {
    if (startup.signal.aborted) return;
    endStartup();
    console.error(error);
    const stage = document.getElementById('stage');
    if (stage) stage.dataset.startup = 'error';
    for (const id of ['loading-sky', 'preparing-meteors', 'startup-progress']) document.getElementById(id).hidden = true;
    if (error?.cause === 'graphics-unavailable') message = 'startup-graphics';
    document.getElementById(message).hidden = false;
    showRetry();
    startup.abort(error);
  }
  document.addEventListener('visibilitychange', watchStartup);
  document.addEventListener('error', scriptError, true);
  watchStartup();

  // Preloads fetch in parallel without holding up the splash. Apply the sheets
  // in document order and wait for them before initializing the sky controls.
  const sheets = document.querySelectorAll('link[rel="preload"][as="style"]');
  const stylesReady = Promise.all(Array.from(sheets, link => new Promise(resolve => {
    link.onload = () => resolve(true);
    link.onerror = () => resolve(false);
    link.rel = 'stylesheet';
  }))).then(results => results.every(Boolean));

  return {
    page, openingHash, language, showDiagnostics, reloadViewKey, chinese, rememberLanguage, updatePageLanguage, stylesReady,
    signal: startup.signal, endStartup, failStartup, offerReload,
  };
})();
