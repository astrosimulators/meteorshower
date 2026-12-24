// SPDX-License-Identifier: AGPL-3.0-only
import { createProgram } from '../webgl-program.js';
import { chordOutsideView, trainOutsideView } from './meteor-culling.js';
import { streak, wakeDuration } from './meteor-light.js';
import { trainCanGlow } from './train-lifetime.js';
import { movingChroma, observerScales } from './meteor-observer.js';
import { colorResponse } from '../sky/appearance.js';
import { recordsPerRow, wakeBlockSize, trailTexels, endpointTexels, instanceFloats } from './meteor-gpu-layout.js';
import { trailShader } from './meteor-trail-shaders.js';
import {
  directTrainShader, residentTrainShader, bakeTrainShader, freshSpanAge,
} from './train-shaders.js';
import { TrailStore, addInstances } from './meteor-trail-store.js';
import { TrainStore } from './meteor-train-store.js';
import { createColumnTable, spectrumUnit } from './train-spectra.js';
import { TrainCache } from './meteor-train-cache.js';
import { createVisibilityTexture, setSkyUniforms, visibilityUniforms } from '../sky/visibility-texture.js';

function neighbourCode(ends, i, age) {
  return -1 - (ends[i - 1] > age ? 1 : 0) - (ends[i + 1] > age ? 2 : 0);
}

const wake = 0;
const directTrain = 1;
const mature = 2;
const textureSize = bytes => `${(bytes / 2 ** 20).toFixed(1)} MiB`;

export function createMeteorTrailRenderer(gl) {
  // Direct atlases last only while their effects are submitted. TrainStore
  // owns long-lived rows, and TrainCache owns the projected snapshots.
  const programs = [];
  let bakeProgram, cache;
  try {
    for (const source of [trailShader, directTrainShader, residentTrainShader]) {
      const program = createProgram(gl, ...source);
      const uniforms = ['cameraRotation', 'lens', 'viewSize', 'refraction', 'pixel', 'columnTable', 'samples',
        ...visibilityUniforms, 'pixelsPerRadian', 'tipRate'];
      programs.push({
        program,
        corner: gl.getAttribLocation(program, 'corner'),
        instance: gl.getAttribLocation(program, 'instance'),
        uniforms: Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(program, name)])),
      });
    }
    bakeProgram = createProgram(gl, ...bakeTrainShader);
    cache = new TrainCache(gl);
  } catch (error) {
    if (bakeProgram) gl.deleteProgram(bakeProgram);
    for (const { program } of programs) gl.deleteProgram(program);
    throw error;
  }

  const stores = [new TrailStore(gl, trailTexels), new TrailStore(gl, endpointTexels)];
  const resident = new TrainStore(gl);
  const bakeCorner = gl.getAttribLocation(bakeProgram, 'corner');
  const bu = Object.fromEntries(['viewSize', 'pixel', 'columnTable', 'pixelsPerRadian', 'cameraPixelsPerRadian', 'refraction',
    'samples', 'atlasColumns', 'atlasStart', 'bakeTime', 'birthCutoff', 'cacheScale']
    .map(key => [key, gl.getUniformLocation(bakeProgram, key)]));
  const instances = gl.createBuffer();
  const columns = createColumnTable(gl);
  const visibility = createVisibilityTexture(gl);
  const targets = [...programs, cache];
  let observer, refraction, extinction;
  let drawResidents = false;
  let time = 0;
  let firstUnbaked = Infinity;

  return {
    get residentCount() { return resident.count; },
    setAppearance(profile, curve = colorResponse(profile)) {
      observer = observerScales(profile, curve);
      visibility.setObserver(observer, targets);
    },
    pointChroma(head, flux, gain) {
      return movingChroma(observer, head, flux, gain);
    },
    report() {
      const mode = cache.visible ? `topocentric cache · cache age ${(time - cache.current.finished).toFixed(2)} s`
        : cache.enabled ? 'preparing cache' : 'direct';
      return `Mature train textures: ${textureSize(resident.bytes)} atlas · ${textureSize(cache.bytes)} cache`
        + ` · ${textureSize(resident.bytes + cache.bytes)} total\n`
        + `Visibility: ${resident.drawn} mature trains · ${resident.segments} spans submitted · ${mode}`;
    },
    removeResident(train) { resident.remove(train); },
    clearResidents() { resident.clear(); cache.clear(); },
    begin(currentTime, showResidents) {
      time = currentTime;
      firstUnbaked = Infinity;
      drawResidents = showResidents;
      resident.begin();
      for (const store of stores) store.begin();
    },
    beginTrains(trainCount, camera, dpr) {
      // Decide before taking a birth cutoff. All rows must be available
      // for direct drawing while the replacement snapshot is prepared.
      if (refraction !== camera.refraction || extinction !== camera.visibility.extinctionSite) {
        cache.invalidate();
        refraction = camera.refraction;
        extinction = camera.visibility.extinctionSite;
      }
      return cache.plan(drawResidents ? trainCount : 0, drawResidents ? resident.spans : 0,
        camera, dpr, time);
    },
    noteUnbaked(train) {
      firstUnbaked = Math.min(firstUnbaked, train.birth);
    },
    matureTrain(train, age, camera, widthCss, heightCss, pixel) {
      if (age >= train.end) return;
      if (!train.slot) resident.add(train, age);
      // The projected cache omits the prompt lines. Keep them in the
      // real-time pass while any segment could still be emitting them.
      if (age < train.emission.promptEnd)
        firstUnbaked = Math.min(firstUnbaked, train.birth);
      const weight = cache.weight(train.birth, time);
      if (weight > 0 && trainCanGlow(train.emission, age)
          && !trainOutsideView(train.bounds, age, camera, widthCss, heightCss, pixel)) resident.drawTrain(train, age, weight);
    },
    meteor(meteor, age, camera, widthCss, heightCss, pixel, contrast = 1) {
      const last = meteor.sampleCount - 1;
      const start = Math.max(0, Math.floor((age - wakeDuration(meteor)) / meteor.dt));
      const end = Math.min(last, Math.floor(age / meteor.dt));
      if (start >= end) return;
      const pad = 0.5 * streak.width * streak.haloWidth + pixel;
      if (chordOutsideView(meteor.samples, start, end, camera, widthCss, heightCss, pad)) {
        stores[wake].retain(meteor);
        return;
      }
      const effect = stores[wake].queue(meteor, Math.ceil(meteor.sampleCount / recordsPerRow));
      meteor.atlas = null;
      const base = effect.row * recordsPerRow;
      const { wakeEnds } = meteor;
      for (let block = Math.floor(start / wakeBlockSize); block * wakeBlockSize < end; block++) {
        if (age >= wakeEnds[block]) continue;
        const stop = Math.min(end, (block + 1) * wakeBlockSize);
        const first = Math.max(start, block * wakeBlockSize);
        addInstances(effect.page, base + first, age, contrast, stop - first);
      }
    },
    train(train, age, camera, widthCss, heightCss, pixel) {
      if (age >= train.end) return;
      const { times, spanEnds, duration, bounds } = train;
      const { tipRate } = camera.detail;
      if (age <= times[0]) return;
      if (trainOutsideView(bounds, age, camera, widthCss, heightCss, pixel)) {
        // Keep an existing texture allocation during a pan so it can be reused.
        stores[directTrain].retain(train);
        return;
      }
      const { page, row } = stores[directTrain].queue(train, 1);
      const base = row * recordsPerRow;
      // Negative codes mark the two live neighbours for curve tangents.
      // Match the resident row even after its prompt-only ends are trimmed.
      // Fully deposited spans need one instance each. Only the newest
      // fraction of a second can still require subspans at the moving tip.
      let i = 0;
      for (; i < spanEnds.length && times[i + 1] <= age - freshSpanAge; i++) {
        if (age < spanEnds[i]) addInstances(page, base + i, age, neighbourCode(spanEnds, i, age));
      }
      for (; i < spanEnds.length && times[i] < age; i++) {
        if (age >= spanEnds[i]) continue;
        const start = Math.max(times[i], age - duration);
        const end = Math.min(times[i + 1], age);
        const fine = Math.min(end, age - freshSpanAge);
        if (start < fine) addInstances(page, base + i, age, neighbourCode(spanEnds, i, age));
        for (let left = Math.max(start, fine), part = 0; left < end; left += 1 / tipRate, part++)
          addInstances(page, base + i, age, part);
      }
    },
    updateCache(corners, camera) {
      resident.flush();
      if (drawResidents || stores[directTrain].pages.some(page => page.length)) columns.bind(camera.visibility.extinctionSite);
      cache.update(time, camera, resident, firstUnbaked, (work, page, row, count) => {
        gl.useProgram(bakeProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, corners);
        gl.enableVertexAttribArray(bakeCorner);
        gl.vertexAttribPointer(bakeCorner, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(bu.viewSize, cache.size, cache.size);
        gl.uniform1f(bu.pixel, 1);
        gl.uniform1f(bu.pixelsPerRadian, cache.size * cache.scale / 2);
        gl.uniform1f(bu.cacheScale, cache.scale);
        gl.uniform1f(bu.cameraPixelsPerRadian, work.pixelScale);
        gl.uniform1i(bu.columnTable, spectrumUnit);
        gl.uniform1f(bu.refraction, work.refraction);
        gl.uniform1i(bu.atlasStart, row);
        gl.uniform1f(bu.bakeTime, work.time);
        gl.uniform1f(bu.birthCutoff, work.cutoff);
        gl.uniform1i(bu.samples, 0);
        gl.uniform1i(bu.atlasColumns, page.size);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, page.texture);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count * page.size);
        gl.disableVertexAttribArray(bakeCorner);
      });
    },
    hasInstances() {
      return (drawResidents && (resident.drawn > 0 || cache.visible))
        || stores.some(store => store.pages.some(page => page.length > 0));
    },
    draw(corners, camera, widthCss, heightCss, scale) {
      visibility.bind(camera.visibility);
      if (drawResidents) cache.draw(corners, camera, time);
      for (let kind = 0; kind < programs.length; kind++) {
        if (kind === mature && !drawResidents) continue;
        const { program, corner, instance, uniforms: u } = programs[kind];
        const store = kind === mature ? resident.pages : stores[kind].pages;
        if (!store.some(page => page.length > 0)) continue;
        gl.useProgram(program);
        gl.uniformMatrix3fv(u.cameraRotation, false, camera.rotation);
        gl.uniform2f(u.lens, camera.x, camera.y);
        gl.uniform2f(u.viewSize, widthCss, heightCss);
        gl.uniform1i(u.columnTable, spectrumUnit);
        gl.uniform1f(u.refraction, camera.refraction);
        gl.uniform1f(u.pixel, 1 / scale);
        if (kind === directTrain) gl.uniform1f(u.tipRate, camera.detail.tipRate);
        gl.uniform1i(u.samples, 0);
        setSkyUniforms(gl, u, camera.visibility);
        gl.uniform1f(u.pixelsPerRadian, camera.pixelsPerRadian);
        gl.bindBuffer(gl.ARRAY_BUFFER, corners);
        gl.enableVertexAttribArray(corner);
        gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(instance);
        gl.bindBuffer(gl.ARRAY_BUFFER, instances);
        gl.vertexAttribPointer(instance, instanceFloats, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(instance, 1);
        for (const page of store) {
          if (!page.length) continue;
          gl.bindTexture(gl.TEXTURE_2D, page.texture);
          gl.bufferData(gl.ARRAY_BUFFER, page.refs, gl.STREAM_DRAW, 0, page.length);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, page.length / instanceFloats);
        }
        gl.vertexAttribDivisor(instance, 0);
        gl.disableVertexAttribArray(instance);
        gl.disableVertexAttribArray(corner);
      }
      gl.bindTexture(gl.TEXTURE_2D, null);
    },
    releaseUnused() {
      for (const store of stores) store.releaseUnused();
    },
    dispose() {
      for (const store of stores) store.dispose();
      for (const { program } of programs) gl.deleteProgram(program);
      gl.deleteBuffer(instances);
      visibility.dispose();
      columns.dispose();
      resident.clear();
      cache.dispose();
      gl.deleteProgram(bakeProgram);
    },
  };
}
