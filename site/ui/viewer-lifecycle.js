// SPDX-License-Identifier: AGPL-3.0-only
const { signal, endStartup, failStartup, offerReload } = window.meteorStartup;

export function setupViewerLifecycle({ stage, byId, local, onReady, onStop }) {
  const screen = byId('startup-screen');
  let state = signal.aborted ? 'failed' : 'loading';
  let sky = false;
  let worker = false;

  function stopStartup() {
    state = 'failed';
    stage.dataset.ready = 'false';
    onStop(false);
  }
  signal.addEventListener('abort', stopStartup, { once: true });

  function revealWhenReady() {
    if (state !== 'loading' || !sky) return;
    if (!worker) {
      stage.dataset.startup = 'meteors';
      byId('loading-sky').hidden = true;
      byId('preparing-meteors').hidden = false;
      return;
    }
    signal.removeEventListener('abort', stopStartup);
    endStartup();
    state = 'ready';
    onReady();
    stage.inert = false;
    stage.dataset.startup = '';
    stage.dataset.ready = 'true';
    screen.inert = true;
    screen.classList.add('is-leaving');
    const fade = screen.getAnimations().find(animation => animation.transitionProperty === 'opacity');
    if (!fade) {
      screen.hidden = true;
      return;
    }
    // WebKit can suspend the animation timeline while the renderer is already running.
    const deadline = setTimeout(finish, fade.effect.getComputedTiming().endTime + 100);
    function finish() {
      clearTimeout(deadline);
      screen.hidden = true;
    }
    fade.finished.then(finish, finish);
  }

  function fail(error) {
    if (state === 'failed') return;
    if (state === 'loading') return failStartup(error);
    state = 'failed';
    console.error(error);
    stage.dataset.ready = 'false';
    const interruptedView = onStop(true);
    for (const dialog of stage.querySelectorAll('dialog[open]')) dialog.close();
    stage.classList.add('is-unavailable');
    byId('sky-status').textContent = local('Sky unavailable', '无法显示星空');
    byId('sky-status').hidden = false;
    byId('sky-clock').hidden = true;
    byId('viewer-error-message').textContent = error.message === 'WebGL context lost'
      ? local('The graphics connection was interrupted.', '图形连接已中断。')
      : local('The simulation stopped. Reopen this view to try again.', '模拟已停止，请重新打开此视图。');
    byId('viewer-error').hidden = false;
    offerReload(byId('reload-view'), interruptedView);
  }

  return {
    get ready() { return state === 'ready'; },
    get failed() { return state === 'failed'; },
    get waitingForSky() { return !sky && state === 'loading'; },
    skyReady() { sky = true; revealWhenReady(); },
    workerReady() { worker = true; revealWhenReady(); },
    fail,
  };
}
