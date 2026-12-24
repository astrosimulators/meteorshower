// SPDX-License-Identifier: AGPL-3.0-only
// Modified 2026-12-08. Sky setup and canvas interaction are based on the
// Stellarium Web Engine simple HTML frontend, © 2022 Stellarium Labs SRL.

import { loadSkyData } from './sky/sky-data.js';
import { setupObservingControls } from './ui/observing-controls.js';
import { createRateEstimate } from './sky/rate-estimate.js';
import { createViewAddress } from './ui/view-address.js';
import { setupSkyOnly } from './ui/sky-only.js';
import { setupSkyControls } from './ui/sky-controls.js';
import { setupShareControls } from './ui/share-controls.js';
import { setupInfoControls } from './ui/info-controls.js';
import { createStellarium } from './sky/stellarium.js';
import { createViewerSession } from './viewer-session.js';
import { createViewerFrame } from './viewer-frame.js';
import { setupMeteorDiagnostics } from './ui/meteor-diagnostics.js';
import { showerGroups } from './showers/presets.js';
import { setupShowerControls } from './ui/shower-controls.js';
import { createShowerState } from './showers/shower-state.js';
import { createLiveEditors, setupDialogs } from './ui/dialogs.js';
import { setupRadiantPicker } from './ui/radiant-picker.js';
import { setupRadiantOverlay } from './ui/radiant-overlay.js';
import { setupViewerInput } from './ui/viewer-input.js';
import { chinese, rememberLanguage, updatePageLanguage } from './ui/locale.js';
import { visualObserver } from './sky/appearance.js';
import { createSkyLayers } from './sky/sky-layers.js';
import { defaultViewLayers, defaultViewSelects } from './view-settings.js';
import { setupViewerNotices } from './ui/viewer-notices.js';
import { setupViewerLifecycle } from './ui/viewer-lifecycle.js';

const { page: startupPage, openingHash, language: startupLanguage, showDiagnostics, stylesReady } = window.meteorStartup;
const shower = createShowerState();
const displayLayers = { ...defaultViewLayers };
const viewAddress = createViewAddress(() => viewer.ready && session.captureView(), shower.presets);

const byId = id => document.getElementById(id);
const stage = byId('stage');
setupViewerInput(stage);
setupDialogs(stage);
const skyCanvas = byId('stel-canvas');
const initial = viewAddress.read(startupPage.hash);
let language = startupLanguage;
let observing;
let session;
let stel;
let sky;
const estimateRate = createRateEstimate();
let rateUpdate = 0;
let lastEstimate = -Infinity;
let viewWidth = 0;
let viewHeight = 0;
let overlayScale = 0;
let customSightline;
const rateUpdateInterval = 225;
const local = (english, translated) => language === chinese ? translated : english;
const notices = setupViewerNotices(stage, byId('event-note'), byId('sky-status'));
const layers = createSkyLayers(() => language === chinese,
  initial?.view?.selects.panorama ?? defaultViewSelects.panorama, onTerrainResolved, updatePanorama);

function onTerrainResolved(visible) {
  if (visible !== session.options.panorama) {
    session.setPanorama(visible);
    updatePanorama();
    viewAddress.publish();
    if (!skyControls.showPanoramaError()) notices.show(local('Could not load this panorama', '地景加载失败'));
    return;
  }
  updatePanorama();
  diagnostics.profiler.clearResult();
  placement.refreshTerrain();
  requestViewingUpdate();
}

const viewer = setupViewerLifecycle({
  stage, byId, local, onReady() {
    if (showDiagnostics) diagnostics.enableProfile();
    setViewControlsEnabled(true);
    if (window.location.hash !== openingHash) navigate(window.location.hash);
    else if (initial?.invalid) notices.show(local(
      'Invalid link. Showing the default shower.', '链接无效，已显示默认流星雨。'));
    else reportCustomConditions();
  },
  onStop(started) {
    // Restore the original camera before saving the link for recovery.
    diagnostics.profiler.cancel();
    if (started) placement.cancel();
    const interruptedView = started && viewAddress.snapshot(session.captureView());
    session?.planner.stop();
    observing?.stop();
    stel?.stopRendering();
    frame.stop();
    sky?.dispose();
    if (started) setViewControlsEnabled(false);
    return interruptedView;
  },
});
const radiantOverlay = setupRadiantOverlay(stage, skyCanvas);
const diagnostics = setupMeteorDiagnostics({
  local,
  enabled: showDiagnostics,
  stage, byId, engine: () => stel, pause: () => frame.pause(), updateViewAddress: viewAddress.publish,
  context: () => ({
    shower, time: observing.timestamp, frame, canvas: skyCanvas, scale: overlayScale,
    milkyWay: layers.milkyWay.description, panorama: layers.terrain.visible,
  }),
});

const frame = createViewerFrame({
  viewer, layers, display: displayLayers, diagnostics,
  updateUI: drawFrame,
});

const skyControls = setupSkyControls({
  byId, local, preparePanoramas: layers.terrain.prepare,
  onConstellations(enabled) {
    if (enabled === displayLayers.constellations) return;
    session.setConstellations(enabled);
    updateSkyControls();
    viewAddress.publish();
  },
  onLight(level) {
    if (level === session.options.bortle) return;
    session.setLight(level);
    notices.clear();
    updateSkyControls();
    viewAddress.publish();
  },
  onPanorama(panorama) {
    if (panorama === session.options.panorama) return layers.terrain.retry();
    session.setPanorama(panorama);
    updatePanorama();
    viewAddress.publish();
  },
  onLanguage(nextLanguage) {
    rememberLanguage(nextLanguage);
    if (nextLanguage === language) return;
    notices.clear();
    language = nextLanguage;
    renderLanguage();
  },
});
const shareControls = setupShareControls({
  byId, local, shower, linkFor: viewAddress.shareLink,
  onCopied: () => notices.show(local('Link copied', '链接已复制'), 2000),
});
setupInfoControls({ byId, local, language: () => language });
const skyOnly = setupSkyOnly({ stage, canvas: skyCanvas, byId, local });

function currentRadiant(source) {
  return session.radiant(session.date().getTime(), source);
}

function reportCustomConditions(previousSpeed) {
  const { speed, custom } = shower.current;
  if (!custom) return;
  const notes = [];
  if (speed < previousSpeed) {
    notes.push(local(`Speed limited to ${speed} km/s for this radiant and date.`,
      `受辐射点和日期限制，速度已调至 ${speed} 千米/秒。`));
  }
  if (sky.belowHorizon(currentRadiant())) {
    notes.push(local('Radiant below the horizon. Try another time or location.', '辐射点在地平线下方。请尝试其他时间或地点。'));
  }
  if (notes.length) notices.show(notes.join(' '));
}

const editors = createLiveEditors(
  () => {
    showerControls.refreshAnnual();
    session.beginEdit();
    // A camera movement may still be waiting for the periodic URL update.
    viewAddress.publish();
  },
  accepted => {
    // Recovery already captured the opening view before stopping the renderer.
    if (!viewer.ready) return;
    const original = session.finishEdit(accepted);
    if (!original) return;
    renderSession();
    if (!accepted) notices.clear();
    else if (session.followsPeaks) observing.announceSite(original.view.location);
    else reportCustomConditions(original.requestedSpeed);
  },
);

const placement = setupRadiantPicker({
  byId, local, overlay: radiantOverlay, hasDraft: () => viewAddress.draft.exists,
  enabled: () => viewer.ready && shower.current.custom && !skyOnly.active && !diagnostics.profiler.active,
  locate: source => sky.locateRadiant(currentRadiant(source), layers.terrain.visible),
  projectOnSky: radiant => sky.projectVisible(radiant),
  pan: (observed, duration) => session.panToRadiant(observed, duration),
  pick: (u, v) => sky.pickRadiant(u, v),
  begin() {
    notices.clear();
    radiantOverlay.setLabel(local('Radiant', '辐射点'));
    session.beginPlacement();
  },
  finish(create, radiant) {
    const { speed } = shower.current;
    session.finishPlacement(create, radiant);
    if (radiant && create) viewAddress.draft.claim();
    if (!viewer.ready) return;
    renderSession();
    if (editors.resume()) return;
    if (radiant && create) notices.show(local('Use Edit to change the rate, brightness and speed.', '点按“编辑”可调整流量、亮度分布和速度。'));
    else if (radiant) reportCustomConditions(speed);
  },
});

const showerControls = setupShowerControls({
  custom: {
    pick: placement.start,
    canResume: () => viewAddress.draft.exists && !(shower.current.custom && viewAddress.draft.owned),
    resume() {
      const view = viewAddress.draft.resume();
      if (!view) {
        notices.show(local('The saved shower is no longer available.', '已保存的流星雨不再可用。'));
        return;
      }
      session.restoreView(view);
      notices.clear();
      renderSession();
      reportCustomConditions();
    },
  },
  byId, shower, groups: showerGroups, local, language: () => language,
  onSelect(id, year) {
    viewAddress.publish();
    const previous = session.planningSite();
    session.selectShower(id, year);
    notices.clear();
    renderSession();
    observing.announceSite(previous);
  },
  onEdit(key, value) {
    session.editShower(key, value);
    notices.clear();
  },
  onReset() {
    session.resetShower();
    notices.clear();
    showerControls.updateInputs();
    if (showerControls.editorOpen) return requestViewingUpdate();
    viewAddress.publish();
    notices.show(local('Shower preset restored.', '已恢复流星雨预设。'));
  },
  onEditorOpened: requestViewingUpdate,
  bindEditor: editors.bind,
});

function updateRadiantLabel() {
  const { custom, label, labelZh } = shower.current;
  radiantOverlay.setLabel(custom ? local('Radiant', '辐射点')
    : local(label, labelZh) + local(' radiant', '辐射点'), custom);
}

// Refresh the UI only after the observer, shower and camera have changed together.
function renderSession() {
  requestViewingUpdate();
  updateRadiantLabel();
  showerControls.updateInputs();
  observing.refresh();
  session.planner.prepare();
  updateSkyControls();
  updatePanorama();
  viewAddress.publish();
}

function requestViewingUpdate() {
  rateUpdate = 0;
}

function updateViewing(timestamp) {
  const date = session.date();
  const time = date.getTime();
  const { viewing, zhr } = session.conditions(time, sky.populationLuminance());
  frame.conditions = viewing;
  customSightline = shower.current.custom ? sky.locateRadiant(viewing.radiant, layers.terrain.visible) : null;
  if (stel.core.time_speed !== 0) observing.tick(date);
  const showTimelineRate = observing.timeline.needsEstimate;
  if (!showerControls.editorOpen && !showTimelineRate &&
      (frame.placing || skyOnly.active || stage.querySelector('dialog[open]'))) return;
  // During a seek the observer is invalidated every frame. Coalesce the
  // field integral independently, with an immediate sample on commit.
  if (rateUpdate && timestamp - lastEstimate < rateUpdateInterval) return;
  lastEstimate = timestamp;
  const rate = estimateRate(viewing, sky.meteorCamera());
  const target = showTimelineRate ? observing.timeline : showerControls;
  target.setEstimatedRate(rate, viewing.altitude, zhr);
}

function drawFrame(timestamp, width, height, dpr) {
  if (width < 1 || height < 1) return;
  layers.frameReady();
  const resizedView = viewWidth !== width || viewHeight !== height || overlayScale !== dpr;
  viewWidth = width;
  viewHeight = height;
  overlayScale = dpr;
  const aimed = session.aimIfPending(width / height, viewer.ready ? 0.25 : 0, radiantOverlay.framingBounds);
  if (viewer.waitingForSky && !aimed && layers.terrain.visible &&
      stel._prototype_star_catalog_ready()) {
    viewer.skyReady();
  }
  if (viewer.ready && !diagnostics.profiler.active) viewAddress.tick(timestamp);
  if (!layers.terrain.visible) return;
  if (!frame.conditions || timestamp - rateUpdate > rateUpdateInterval || rateUpdate === 0) {
    updateViewing(timestamp);
    rateUpdate = timestamp;
  }
  const original = customSightline && !customSightline.visible ? null : frame.conditions;
  const marker = frame.placing
    ? placement.preview(original, currentRadiant)
    : original;
  radiantOverlay.render(width, height, resizedView, marker,
    frame.placing || (!skyOnly.active && displayLayers['show-radiant']), sky.projectVisible);
}

function updateSkyControls() {
  skyControls.update({ constellations: displayLayers.constellations, bortle: session.options.bortle });
}

function updatePanorama() {
  skyControls.updatePanorama(session.options.panorama, layers.terrain.visible, layers.terrain.degraded);
}

function renderLanguage() {
  updatePageLanguage(language);
  skyControls.updateLanguage(language);
  showerControls.renderLanguage();
  updateRadiantLabel();
  if (stel) {
    observing.refresh();
    layers.constellations(stel, displayLayers.constellations);
    updateSkyControls();
  }
  requestViewingUpdate();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) diagnostics.profiler.cancel();
  frame.pause();
  if (document.hidden) viewAddress.saveForReload();
  else if (viewer.ready) {
    showerControls.refreshAnnual();
    observing.refreshUpcoming();
  }
});
window.addEventListener('pagehide', viewAddress.saveForReload);

function restore(destination) {
  viewAddress.draft.open(destination.hash);
  if (destination.view) session.restoreView(destination.view);
  else session.restoreDefault(destination.shower, destination.year);
  renderSession();
}

function navigate(hash) {
  const destination = viewAddress.read(hash);
  if (!destination) return;
  if (skyOnly.active) skyOnly.restore();
  if (destination.invalid) {
    notices.show(local('Invalid link. View unchanged.', '链接无效，已保留当前视图。'));
    viewAddress.publish();
    return;
  }
  editors.cancel();
  for (const dialog of stage.querySelectorAll('dialog[open]')) dialog.close();
  diagnostics.profiler.cancel();
  placement.cancel();
  notices.clear();
  restore(destination);
  reportCustomConditions();
}

window.addEventListener('hashchange', event => {
  if (!viewer.ready) return;
  // Publishing the camera can replace location.hash before this queued event runs.
  navigate(new URL(event.newURL).hash);
});

function setViewControlsEnabled(enabled) {
  showerControls.setEnabled(enabled);
  skyControls.setEnabled(enabled);
  shareControls.setEnabled(enabled);
  observing.setEnabled(enabled);
  skyOnly.setEnabled(enabled);
  skyCanvas.tabIndex = enabled ? 0 : -1;
}

function setup(engine) {
  if (viewer.failed) {
    engine.stopRendering();
    return;
  }
  stel = engine;
  sky = createStellarium(engine);
  frame.attach(stel, sky, visualObserver);
  session = createViewerSession({ engine, shower, layers, display: displayLayers, frame });
  observing = setupObservingControls({
    byId, local, language: () => language, shower, session, notices, currentRadiant,
    bindEditor: editors.bind, updateInputs: showerControls.updateInputs, requestEstimate: requestViewingUpdate,
  });
  restore(initial?.shower ? initial : { shower: shower.id });
}

if (initial?.shower) shower.select(initial.shower, initial.view?.parameters, initial.view ?? initial);
renderLanguage();
try {
  const [styled, installSkyData] = await Promise.all([stylesReady, loadSkyData(window.meteorStartup.signal)]);
  if (!styled) throw new Error('Could not load viewer styles');
  if (!viewer.failed) window.StelWebEngine({
    wasmFile: byId('sky-wasm').href,
    installSkyData,
    canvas: skyCanvas,
    translateFn: layers.translate,
    onReady: setup,
    onRenderError: viewer.fail,
    ...frame.hooks,
  }).catch(viewer.fail);
} catch (error) {
  viewer.fail(error);
}
