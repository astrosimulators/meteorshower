// SPDX-License-Identifier: AGPL-3.0-only
import { clamp } from '../math.js';
import { minute } from '../sky/observing.js';

export const span = range => range.end - range.start;
export const fraction = (range, time) => clamp((time - range.start) / span(range));
export const instant = (range, position, steps) =>
  range.start + Math.round(span(range) * Math.round(clamp(position) * steps) / steps);

// Zoom never seeks. Keep the selected instant in view even when recentering
// at a boundary, and preserve the same UTC interval through rotation.
export function zoomWindow(bounds, time, duration) {
  if (duration >= span(bounds)) return bounds;
  const width = clamp(Math.round(duration / minute), 30, span(bounds) / minute) * minute;
  if (width >= span(bounds)) return bounds;
  const start = clamp(Math.round(time - width / 2), bounds.start, bounds.end - width);
  return { start, end: start + width };
}

// Separate crowded labels without moving the corresponding ticks.
export function labelPositions(positions, width, spacing = 48) {
  const gap = Math.min(spacing, width / positions.length);
  // Subtract the required gaps, then pool overlapping neighbors at their
  // mean. This keeps a tight group centered above its actual peak times.
  const groups = [];
  for (const [index, position] of positions.entries()) {
    let center = position * width - index * gap;
    let count = 1;
    while (groups.length && groups.at(-1).center > center) {
      const prior = groups.pop();
      center = (prior.center * prior.count + center * count) / (prior.count + count);
      count += prior.count;
    }
    groups.push({ center, count });
  }
  const last = width - (positions.length - .5) * gap;
  return groups.flatMap(({ center, count }) => Array(count).fill(clamp(center, gap / 2, last)))
    .map((center, index) => center + index * gap);
}

export function bindChartGestures(graph, { scrub, commit, zoom, duration }) {
  const contacts = new Map();
  let drag;
  let pinch;
  function distance() {
    const [a, b] = contacts.values();
    return Math.max(4, Math.hypot(b.x - a.x, b.y - a.y));
  }
  graph.addEventListener('pointerdown', event => {
    // The label strip owns ordinary buttons with the same tap, keyboard
    // and assistive activation as the other picker actions.
    if (event.button !== 0 || contacts.size >= 2 || event.target.closest('#night-targets')) return;
    graph.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    contacts.set(event.pointerId, point);
    if (contacts.size === 2) {
      if (drag?.moved) commit();
      drag = null;
      pinch = { width: duration(), distance: distance() };
    } else {
      drag = { ...point, bounds: graph.getBoundingClientRect() };
    }
  });
  function seek(x) {
    scrub((x - drag.bounds.left) / drag.bounds.width);
  }
  graph.addEventListener('pointermove', event => {
    if (!contacts.has(event.pointerId)) return;
    contacts.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && contacts.size === 2) zoom(pinch.width * pinch.distance / distance());
    if (!drag) return;
    if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true;
    if (drag.moved) seek(event.clientX);
  });
  function end(event) {
    if (!contacts.delete(event.pointerId)) return;
    if (drag) {
      if (event.type === 'pointerup') {
        seek(event.clientX);
        commit();
      } else if (drag.moved) commit();
    }
    drag = null;
    if (!contacts.size) pinch = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) graph.addEventListener(type, end);
  graph.addEventListener('wheel', event => {
    event.preventDefault();
    zoom(duration() * Math.exp(clamp(event.deltaY * 0.008, -1, 1)));
  }, { passive: false });
}
