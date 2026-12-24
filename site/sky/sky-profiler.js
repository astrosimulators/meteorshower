// SPDX-License-Identifier: AGPL-3.0-only

const phases = [
  { label: 'Still', pan: false },
  { label: 'Panning', pan: true },
];
const warmupMs = 900;
const sampleMs = 4200;
const panRadians = 20 * Math.PI / 180;

function summarize(label, frames) {
  const count = frames.length;
  if (!count) return [label + ' | no frames'];
  const average = key => frames.reduce((sum, frame) => sum + frame[key], 0) / count;
  const ms = key => average(key).toFixed(2);
  const intervals = frames.map(frame => frame.interval).sort((a, b) => a - b);
  const p95 = intervals[Math.floor((count - 1) * 0.95)];
  return [
    `${label} | ${count} frames | ${(1000 / average('interval')).toFixed(1)} fps | p95 interval ${p95.toFixed(1)} ms`,
    `  CPU ${ms('total')} ms · engine update ${ms('update')} · meteor update ${ms('meteorUpdate')} · app update ${ms('appUpdate')}`,
    `  Sky preparation ${ms('prepare')} ms · stars ${ms('stars')} · planets ${ms('planets')} · terrain ${ms('terrain')} · atmosphere ${ms('atmosphere')} · Milky Way ${ms('milkyWay')}`,
    `  Sky WebGL submission ${ms('submission')} ms · meteor overlay ${ms('overlay')} ms`,
  ];
}

export function createSkyProfiler() {
  let run;
  let result;
  let frame;
  function beginPhase(timestamp) {
    run.phaseStart = timestamp;
    run.previous = timestamp;
    run.progress(run.index + 1, phases.length);
  }
  function stop(completed) {
    if (!run) return;
    const { engine, yaw, timeSpeed, finish, frames } = run;
    run = undefined;
    frame = undefined;
    engine.core.observer.yaw = yaw;
    if (engine.core.time_speed !== timeSpeed) engine.core.time_speed = timeSpeed;
    engine._prototype_profile_sky_render(false);
    if (completed) result = [
      'Sky rendering profile (4.2 s per phase, after 0.9 s warm-up)',
      'Meteor positions, train ages and rendering detail held steady during the comparison.',
      'WebGL submission includes CPU-side draw calls, buffer uploads and any driver waits.',
      ...phases.flatMap(({ label }, index) => summarize(label, frames[index])),
    ];
    finish(completed);
  }
  return {
    get active() { return Boolean(run); },
    get result() { return result; },
    clearResult() { result = undefined; },
    start(engine, progress, finish) {
      if (run || !engine) return false;
      result = undefined;
      const { core } = engine;
      run = { engine, yaw: core.observer.yaw, timeSpeed: core.time_speed, index: 0,
        frames: phases.map(() => []), progress, finish };
      if (core.time_speed !== 0) core.time_speed = 0;
      engine._prototype_profile_sky_render(true);
      return true;
    },
    cancel() { stop(false); },
    begin(timestamp) {
      if (!run) return false;
      if (run.phaseStart === undefined) beginPhase(timestamp);
      if (timestamp - run.phaseStart >= warmupMs + sampleMs) {
        run.index++;
        if (run.index === phases.length) {
          stop(true);
          return false;
        }
        beginPhase(timestamp);
      }
      const elapsed = timestamp - run.phaseStart;
      const { observer } = run.engine.core;
      const pan = phases[run.index].pan;
      const yaw = run.yaw + (pan ? panRadians * Math.sin(2 * Math.PI * (elapsed - warmupMs) / sampleMs) : 0);
      if (observer.yaw !== yaw) observer.yaw = yaw;
      const interval = timestamp - run.previous;
      run.previous = timestamp;
      frame = elapsed >= warmupMs && interval > 0 ? { interval, flush: 0, overlay: 0 } : undefined;
      return Boolean(frame);
    },
    sky(flush, stars, planets, terrain, atmosphere, milkyWay) {
      if (frame) Object.assign(frame, { flush, stars, planets, terrain, atmosphere, milkyWay });
    },
    overlay(ms) {
      if (frame) frame.overlay += ms;
    },
    frame(update, meteorUpdate, render, appUpdate) {
      if (!run || !frame || frame.stars === undefined) return;
      Object.assign(frame, { update, meteorUpdate, appUpdate, total: update + meteorUpdate + render + appUpdate,
        prepare: Math.max(0, render - frame.flush), submission: Math.max(0, frame.flush - frame.overlay) });
      run.frames[run.index].push(frame);
      frame = undefined;
    },
  };
}
