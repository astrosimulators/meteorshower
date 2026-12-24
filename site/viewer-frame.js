// SPDX-License-Identifier: AGPL-3.0-only
import { MeteorSimulation } from './meteor/meteor-simulation.js';
import { createMeteorScene } from './meteor/meteor-scene.js';
import { RenderDetail } from './render-detail.js';
import { applyAppearance } from './sky/appearance.js';
import { createSceneDisplay } from './sky/scene-display.js';
import { siteResource } from './resources.js';

// The engine owns requestAnimationFrame. Advance lights before the sky,
// composite meteors behind the terrain, then present the complete scene
// before updating the UI and accounting for the whole frame.
export function createViewerFrame({ viewer, layers, display, diagnostics, updateUI }) {
  const { profiler } = diagnostics;
  const detail = new RenderDetail();
  let engine;
  let sky;
  let simulation;
  let scene;
  let screen;
  let overlay;
  let previous = 0;
  let interval = 0;
  let started = 0;
  let meteorWork = 0;
  let spare = false;

  function attach(module, adapter, appearance) {
    engine = module;
    sky = adapter;
    layers.assets.attach(engine);
    layers.terrain.attach(engine);
    screen = createSceneDisplay(engine.glContext);
    scene = createMeteorScene(engine, sky);
    frame.setAppearance(appearance);
    simulation = new MeteorSimulation({
      engine, scene, workerUrl: siteResource('meteor/meteor-worker.js'),
      onLimit: diagnostics.limit, onReady: viewer.workerReady, onError: viewer.fail,
    });
  }

  function recordPass(start) {
    const elapsed = performance.now() - start;
    meteorWork += elapsed;
    if (profiler.active) profiler.overlay(elapsed);
  }

  const hooks = {
    frameProfiler: profiler,
    drawingScale: () => detail.current.resolution,
    beforeRender(timestamp) {
      started = performance.now();
      interval = previous ? timestamp - previous : 0;
      previous = timestamp;
      meteorWork = 0;
      // Freeze the storm during comparisons. Keep the clock current so
      // resuming advances only one frame, including after a cancelled run.
      if (profiler.active) return;
      // A spare frame is not evidence of spare bandwidth. Speculative
      // landscapes must yield to the visible sky, including a late atlas.
      layers.terrain.frame(started, viewer.ready && spare && !layers.milkyWay.loading && !layers.assets.loading);
      sky.scintillation(timestamp / 1000, display.scintillation);
      if (frame.placing) return;
      const start = performance.now();
      const limited = simulation.advance(interval, timestamp, viewer.ready ? frame.conditions : undefined);
      meteorWork = performance.now() - start;
      diagnostics.showLimit(limited);
    },
    beginAtmosphere(width, height, dpr) {
      const start = performance.now();
      overlay = !frame.placing && frame.conditions
        ? scene.prepare(simulation, display['show-trains'], width, height, dpr, detail.current) : null;
      if (overlay) diagnostics.effectsPass();
      recordPass(start);
      screen.beginAtmosphere();
    },
    requestSurvey: layers.assets.requestSurvey,
    drawGalaxy: layers.milkyWay.draw,
    beginScene() {
      screen.begin();
    },
    compositeSky(...args) {
      screen.compositeSky(overlay, ...args);
    },
    presentScene(red, green, blue) {
      screen.present(red, green, blue);
    },
    afterRender(timestamp, width, height, dpr) {
      updateUI(timestamp, width, height, dpr);
      if (profiler.active) return;
      const work = performance.now() - started;
      spare = interval > 0 && interval < 40 && work < 0.65 * Math.max(1000 / 60, interval);
      diagnostics.frame(interval, work, meteorWork);
      if (viewer.ready) detail.observe(interval, work);
    },
  };

  const frame = {
    attach, hooks,
    setAppearance(profile) {
      const response = applyAppearance(engine, screen, layers.milkyWay, profile);
      scene.setAppearance(profile, response);
    },
    conditions: undefined,
    placing: false,
    suspendMeteors() {
      frame.placing = true;
      simulation.clearLighting();
    },
    resumeMeteors() { frame.placing = false; },
    pause() {
      previous = 0;
      detail.pause();
      diagnostics.discardPartialSample();
    },
    clearPending() {
      frame.conditions = undefined;
      simulation.clearPending();
      profiler.clearResult();
    },
    reset() {
      frame.conditions = undefined;
      detail.reset();
      simulation.reset();
      scene.clear();
      diagnostics.showLimit(false);
      diagnostics.reset();
      profiler.clearResult();
    },
    report() {
      return [layers.terrain.report(), 'Sky assets: ' + layers.assets.report().join(' · '),
        detail.report(), ...simulation.report()];
    },
    stop() {
      simulation?.stop();
      layers.assets.dispose();
      layers.terrain.dispose();
      layers.milkyWay.dispose();
      scene?.dispose();
      screen?.dispose();
    },
  };
  return frame;
}
