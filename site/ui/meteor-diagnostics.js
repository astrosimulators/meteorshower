// SPDX-License-Identifier: AGPL-3.0-only
import { buildId } from '../resources.js';
import { radians } from '../math.js';
import { createSkyProfiler } from '../sky/sky-profiler.js';
import { suspendedGapMs } from '../meteor/meteor-simulation.js';
import { createDialogCopy } from './clipboard.js';
import { bindDialog } from './dialogs.js';

const renderer = 'GPU trails and afterglows';

export function setupMeteorDiagnostics({ local, context, enabled, stage, byId, engine, pause, updateViewAddress }) {
  const stormStatus = byId('storm-status');
  const profiler = createSkyProfiler();
  const profileProgress = byId('sky-profile-progress');
  const profileStep = byId('sky-profile-step');
  const open = byId('open-meteor-diagnostics');
  const dialog = byId('meteor-diagnostics');
  const report = byId('meteor-diagnostics-report');
  const status = byId('meteor-diagnostics-status');
  const copy = byId('copy-meteor-diagnostics');
  const profile = byId('start-sky-profile');
  const clipboard = createDialogCopy(dialog, report, [copy]);
  const limits = new Map();
  let latest;
  let gpuFrames = 0;
  let started = performance.now();
  let frameCount = 0;
  let frameTotal = 0;
  let workTotal = 0;
  let meteorWorkTotal = 0;
  let slowFrames = 0;
  let recentTiming = 'Waiting for frames';

  function discardPartialSample() {
    frameCount = frameTotal = workTotal = meteorWorkTotal = slowFrames = 0;
  }

  function setProfiling(active) {
    stage.classList.toggle('is-profiling', active);
    profileProgress.hidden = !active;
    // The still and panning measurements must have the same field of view.
    byId('stel-canvas').inert = byId('radiant-marker').inert = active;
  }

  function startProfile() {
    if (!profiler.start(engine(), (step, total) => {
      profileStep.textContent = local(`Profiling sky rendering · ${step}/${total}`, `正在分析天空渲染 · ${step}/${total}`);
    }, completed => {
      setProfiling(false);
      updateViewAddress();
      if (completed) showReport();
      else open.focus({ preventScroll: true });
    })) return false;
    // Keep the scene and rendering detail fixed while profiling.
    // Discard partial windows to avoid mixing comparison and live timings.
    pause();
    setProfiling(true);
    profileStep.textContent = local('Starting profile', '准备分析');
    byId('cancel-sky-profile').focus({ preventScroll: true });
    return true;
  }

  byId('cancel-sky-profile').addEventListener('click', profiler.cancel);

  function describeView() {
    const { shower, time, frame, canvas, scale, milkyWay, panorama } = context();
    const { zhr, r, speed } = shower.current;
    const rate = (frame.conditions?.rate ?? 0).toFixed(1);
    return [
      `Build ${buildId} | ${shower.id} | ${shower.hasPeaks ? 'Peak ZHR' : 'ZHR'} ${zhr} | r ${r} | ${speed} km/s | ${time}`,
      `View: ${Math.round((engine()?.core.fov ?? 0) / radians)}° field of view | ${panorama}`,
      `Scheduled rate: ${rate}/s across the sky`,
      `Drawing buffer: ${canvas.width} × ${canvas.height} | DPR ${window.devicePixelRatio}`,
      `Render scale: ${scale.toFixed(2)}×`,
      `Milky Way: ${milkyWay}`,
      ...frame.report(),
    ];
  }

  function snapshot() {
    const now = performance.now();
    const age = time => Math.max(0, (now - time) / 1000).toFixed(1);
    const details = [];
    if (latest) {
      const { reason, phase, value, cap, timestamp, frameMs } = latest;
      details.push(`Latest limit: ${reason} (${phase}), ${value}/${cap}, ${age(timestamp)}s ago`);
      details.push(`At limit: ${renderer} | frame interval ${frameMs.toFixed(1)} ms`);
      details.push('Limit hits:');
      for (const [key, count] of limits) details.push(`  ${key}: ${count}`);
    } else {
      details.push('Latest limit: none recorded');
    }
    return [
      `${document.title} · ${report.getAttribute('aria-label')}`,
      `Trail renderer: ${renderer}`,
      `Last effects pass: ${gpuFrames ? renderer : 'Waiting for visible effects'}`,
      ...details,
      ...describeView(),
      `Effects passes: GPU ${gpuFrames}`,
      `Recent live frames: ${recentTiming}`,
      `Recording: ${age(started)}s in this view`,
      ...(profiler.result ?? []),
      `Browser: ${navigator.userAgent}`,
    ].join('\n');
  }

  open.hidden = !enabled;
  const showReport = bindDialog(open, dialog, {
    beforeOpen() {
      clipboard.reset();
      report.value = snapshot();
      status.textContent = '';
    },
  });
  profile.addEventListener('click', () => {
    dialog.close();
    if (!startProfile()) showReport();
  });
  copy.addEventListener('click', async () => {
    const copied = await clipboard.write(copy, () => {
      report.value = snapshot();
      status.textContent = '';
      return report.value;
    });
    if (copied === undefined) return;
    status.textContent = copied ? local('Report copied', '报告已复制')
      : local('Copy the selected report manually.', '请手动复制已选中的报告。');
  });

  return {
    profiler, discardPartialSample,
    showLimit(limited) {
      if (stormStatus.hidden === limited) stormStatus.hidden = !limited;
      if (!limited) return;
      const label = local('Meteor solver overloaded', '流星计算负载过高');
      if (stormStatus.textContent !== label) stormStatus.textContent = label;
    },
    enableProfile() { profile.hidden = false; },
    reset() {
      limits.clear();
      latest = undefined;
      gpuFrames = 0;
      discardPartialSample();
      recentTiming = 'Waiting for frames';
      started = performance.now();
      open.hidden = !enabled;
    },
    limit(reason, phase, value, cap, timing) {
      const key = `${reason} (${phase})`;
      limits.set(key, (limits.get(key) ?? 0) + 1);
      latest = { reason, phase, value, cap, ...timing };
      if (open.hidden) open.hidden = false;
    },
    effectsPass() {
      gpuFrames++;
    },
    frame(interval, work, meteorWork) {
      if (interval <= 0 || interval >= suspendedGapMs) return;
      frameCount++;
      frameTotal += interval;
      workTotal += work;
      meteorWorkTotal += meteorWork;
      if (interval > 25) slowFrames++;
      if (frameTotal < 1000) return;
      recentTiming = `${(1000 * frameCount / frameTotal).toFixed(1)} fps | `
        + `${(workTotal / frameCount).toFixed(1)} ms CPU/frame (`
        + `${(meteorWorkTotal / frameCount).toFixed(1)} ms meteor JS and draw submission) | `
        + `${slowFrames}/${frameCount} frames >25 ms`;
      discardPartialSample();
    },
  };
}
