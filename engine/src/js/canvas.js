/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-08 for the meteor planetarium prototype.

Module.afterInit(function() {
  const canvas = Module.canvas;
  if (!canvas) return;

  const initialSize = canvas.getBoundingClientRect();
  let displayWidth = initialSize.width;
  let displayHeight = initialSize.height;
  const events = new AbortController();
  const listen = (type, handler, options = {}) =>
    canvas.addEventListener(type, handler, { ...options, signal: events.signal });
  const resize = new ResizeObserver(([entry]) => {
    displayWidth = entry.contentRect.width;
    displayHeight = entry.contentRect.height;
  });
  resize.observe(canvas);

  let animationFrame;
  Module.stopRendering = () => {
    window.cancelAnimationFrame(animationFrame);
    resize.disconnect();
    events.abort();
  };
  function stopWithError(error) {
    Module.stopRendering();
    // A draw can fail before the queued context-loss event reaches the canvas.
    // Both paths need the same recovery link and interruption message.
    Module.onRenderError?.(Module.glContext.isContextLost()
      ? new Error('WebGL context lost') : error);
  }
  listen('webglcontextlost', stopWithError);

  // Pointer input and drawing share a frame. Send at most the latest move
  // for each pointer before projection so a touch burst cannot queue renders.
  const pointers = new Map();
  const pointerPosition = (event, rect) => [event.clientX - rect.left, event.clientY - rect.top];
  function flushPointers() {
    if (!pointers.size) return;
    let bounds;
    for (const [id, move] of pointers) {
      if (move) {
        bounds ??= canvas.getBoundingClientRect();
        const [x, y] = pointerPosition(move, bounds);
        Module._core_on_mouse(id, -1, x, y, 1);
      }
      pointers.set(id, null);
    }
  }
  listen('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    flushPointers();
    const [x, y] = pointerPosition(event, canvas.getBoundingClientRect());
    pointers.set(event.pointerId, null);
    canvas.setPointerCapture(event.pointerId);
    Module._core_on_mouse(event.pointerId, 1, x, y, 1);
  });
  listen('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, event);
  });
  function release(event) {
    if (!pointers.has(event.pointerId)) return;
    flushPointers();
    pointers.delete(event.pointerId);
    const [x, y] = pointerPosition(event, canvas.getBoundingClientRect());
    Module._core_on_mouse(event.pointerId, 0, x, y, 1);
  }
  listen('pointerup', release);
  listen('pointercancel', release);
  listen('lostpointercapture', release);
  listen('wheel', event => {
    event.preventDefault();
    const [x, y] = pointerPosition(event, canvas.getBoundingClientRect());
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? displayHeight : 1);
    Module._core_on_zoom(Math.pow(1.05, -Math.max(-240, Math.min(240, delta)) / 60), x, y);
  }, { passive: false });
  // Only the focused sky owns these shortcuts. Leave browser zoom and
  // keyboard navigation in forms and dialogs alone.
  listen('keydown', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const inward = event.key === 'PageUp' || event.key === '+' || event.key === '=';
    if (!inward && event.key !== 'PageDown' && event.key !== '-') return;
    event.preventDefault();
    Module._core_zoomto(Module.core.fov * (inward ? 1 / 1.1 : 1.1), 0);
  });
  listen('contextmenu', event => event.preventDefault());

  function render(timestamp) {
    animationFrame = window.requestAnimationFrame(render);
    if (document.hidden || displayWidth < 1 || displayHeight < 1) return;

    flushPointers();
    const dpr = Math.min(window.devicePixelRatio || 1, Module.drawingScale?.() ?? 2);
    const width = Math.round(displayWidth * dpr);
    const height = Math.round(displayHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    try {
      const profiler = Module.frameProfiler;
      const measure = profiler?.active && profiler.begin(timestamp);
      const start = measure ? performance.now() : 0;
      Module._core_update();
      const updated = measure ? performance.now() : 0;
      Module.beforeRender?.(timestamp);
      const renderStart = measure ? performance.now() : 0;
      Module._core_render(displayWidth, displayHeight, dpr);
      const rendered = measure ? performance.now() : 0;
      Module.afterRender?.(timestamp, displayWidth, displayHeight, dpr);
      if (measure) profiler.frame(updated - start, renderStart - updated,
        rendered - renderStart, performance.now() - rendered);
    } catch (error) {
      stopWithError(error);
    }
  }
  animationFrame = window.requestAnimationFrame(render);
});
