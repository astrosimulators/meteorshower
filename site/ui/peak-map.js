// SPDX-License-Identifier: AGPL-3.0-only
import { formatSolarClock } from '../sky/observing-date.js';
import { clamp } from '../math.js';
import { isPeakTime, visiblePeaks } from '../sky/observing.js';
import { sameSite } from '../sky/observing-planner.js';
import { siteHighlightMs } from './viewer-notices.js';
import { actionHint } from './locale.js';
import { createMapCanvas } from './peak-map-canvas.js';
import { setupPlaceSearch } from './place-search.js';
import { peakName, setActivityZhr, universalClock } from './planning-format.js';

const peakColor = color => `rgb(${color.join(', ')})`;

export function setupPeakMap({ bindEditor, byId, getPeaks, date, local, language, shower,
  site, showCalendar, changeYear, followsPeaks, peakView, choosePeak, chooseSite }) {
  const mapButton = byId('open-peak-map');
  const map = byId('peak-map');
  const stage = map.parentElement;
  const canvas = byId('world-map');
  const mapStatus = byId('map-status');
  const mapLocation = byId('map-location');
  const mapPeaks = byId('map-peaks');
  const mapTime = byId('map-time');
  const calendar = map.querySelector('.map-calendar');
  const done = map.querySelector('.edit-done');
  done.setAttribute('aria-describedby', 'map-location map-time map-status');
  const heading = byId('map-site-heading');
  const recommendedPin = byId('map-recommended-pin');
  const targetPin = byId('map-target-pin');
  const mapCanvas = createMapCanvas(canvas);
  let currentMap;
  let highlightTimer;
  let mapFocusAfterEditing;
  const mapStyle = getComputedStyle(map);
  const peakColors = ['--color-yellow-rgb', '--color-blue-rgb', '--accent-rgb']
    .map(name => mapStyle.getPropertyValue(name).split(',').map(Number));

  function movePin(pin, { latitude, longitude }) {
    pin.style.left = `${(longitude + 180) / 3.6}%`;
    pin.style.top = `${(90 - latitude) / 1.8}%`;
  }

  // A key to all viewing areas, in the same chronological order as the
  // chart. Strength is global, independent of which peaks this pin can see.
  function legendEntry(peak, index, peaks) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'action-button';
    row.dataset.peak = +peak.date;
    row.addEventListener('click', () => {
      if (row.ariaCurrent === 'true' && isPeakTime(date(), peak.date)) return;
      resetSearch();
      currentMap.interacted = true;
      choosePeak(+peak.date);
      showSelection();
    });
    row.style.setProperty('--peak-color', peakColor(peak.color));
    const name = document.createElement('span');
    name.textContent = peaks.length > 1 ? peakName(index, local) : local('Peak', '峰值');
    const primary = peaks.length > 1 && +peak.date === shower.activity.peak;
    const strength = document.createElement(primary ? 'strong' : 'span');
    const rate = setActivityZhr(strength, shower, +peak.date, language(), local);
    row.append(name, strength);
    row.title = [name.textContent, peak.date.toISOString().slice(0, 10), universalClock(peak.date),
      rate].join(' · ');
    row.setAttribute('aria-label', row.title + local(' · Go to the recommended site and peak time', ' · 前往推荐地点和峰值时间'));
    return row;
  }

  function peakHint(count) {
    if (!count) return '';
    return actionHint(local,
      `${count === 1 ? 'Peak' : 'a peak'} to auto-select site and time`,
      `${count === 1 ? '峰值' : '任一峰值'}，自动选择地点和时间`);
  }

  function selectYear(year) {
    const previous = currentMap.point;
    changeYear(year);
    prepareMap(previous);
    loadMap();
  }

  function prepareMap(previous) {
    clearMap();
    const peaks = getPeaks().map((peak, index) => ({ ...peak, color: peakColors[index] }));
    showCalendar(calendar, selectYear);
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    canvas.setAttribute('aria-busy', 'true');
    heading.textContent = peakHint(peaks.length);
    mapPeaks.hidden = !peaks.length;
    mapPeaks.replaceChildren(...peaks.map(legendEntry));
    canvas.setAttribute('aria-describedby', (peaks.length ? 'map-key-caption map-peaks ' : '') +
      'map-keys map-location map-time map-status');
    currentMap = { peaks, ready: false, interacted: false, point: previous };
    showSelection();
  }

  async function loadMap() {
    const view = currentMap;
    const coast = await mapCanvas.coast();
    if (currentMap !== view || !map.open) return;
    view.ready = true;
    const hasViewingArea = mapCanvas.draw(coast, view.peaks);
    canvas.setAttribute('aria-busy', 'false');
    // A card or search result may already have replaced the loading notice.
    if (view.interacted) return;
    if (!coast) {
      mapStatus.textContent = local('Reopen to retry map', '重新打开可重试地图');
    } else if (view.peaks.length && !hasViewingArea) {
      mapStatus.textContent = local('No viewing area at this peak.', '本次峰值无可观测区域。');
    } else {
      mapStatus.textContent = view.status;
    }
  }

  function clearMap() {
    currentMap = null;
    clearHighlight();
    mapFocusAfterEditing = undefined;
    mapPeaks.replaceChildren();
    resetSearch();
  }

  bindEditor(mapButton, map, { beforeOpen: () => prepareMap(), afterOpen: loadMap, afterClose: clearMap });

  function mapPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    return {
      latitude: 90 - 180 * clamp((event.clientY - bounds.top) / bounds.height, 0, 1),
      longitude: 360 * clamp((event.clientX - bounds.left) / bounds.width, 0, 1) - 180,
    };
  }

  // Describe the peak coverage even if the clock is between peaks.
  function selectionStatus(point, time) {
    const { peaks } = currentMap;
    if (!shower.current.zhr) return local('No shower activity', '当前无流星雨活动');
    if (!peaks.length) return local('Local solar time ', '地方平太阳时 ') + formatSolarClock(+time, point.longitude);
    const visible = visiblePeaks(peaks, point).map(peak => peaks.indexOf(peak) + 1);
    if (!visible.length) return local('No peak visible here', '此处峰值不可见');
    if (peaks.length === 1) return local('Peak visible here', '此处峰值可见');
    if (visible.length === 1) {
      return local(`Only peak ${visible[0]} visible`, `此处仅峰值 ${visible[0]} 可见`);
    }
    const list = visible.join(local(', ', '、'));
    return local(`Peaks ${list} visible`, `此处峰值 ${list} 可见`);
  }

  function clearHighlight() {
    clearTimeout(highlightTimer);
    mapLocation.classList.remove('site-change');
  }

  function showSelection() {
    const point = site();
    const automatic = followsPeaks();
    const previous = currentMap.point;
    currentMap.point = point;
    recommendedPin.hidden = !automatic;
    targetPin.hidden = automatic;
    movePin(automatic ? recommendedPin : targetPin, point);
    clearHighlight();
    if (automatic && previous && !sameSite(previous, point)) {
      mapLocation.classList.add('site-change');
      highlightTimer = setTimeout(clearHighlight, siteHighlightMs);
    }
    const time = date();
    showClock(time);
    currentMap.status = selectionStatus(point, time);
    mapStatus.textContent = currentMap.ready || currentMap.interacted
      ? currentMap.status : local('Loading map…', '正在加载地图…');
  }

  function showClock(time) {
    const { point, peaks } = currentMap;
    const automatic = followsPeaks();
    const clock = universalClock(time);
    mapTime.dateTime = time.toISOString();
    const day = mapTime.dateTime.slice(0, 10);
    // A single maximum can also fall on a different day from the time
    // chosen on the chart. Keep the current date visible in that case.
    const showDate = peaks.some(peak => !peak.date.toISOString().startsWith(day));
    mapTime.title = day + ' ' + clock;
    mapTime.textContent = showDate ? day.slice(5) + '\n' + clock : clock;
    mapTime.classList.toggle('with-date', showDate);
    for (const card of mapPeaks.children) {
      const instant = Number(card.dataset.peak);
      const current = automatic && isPeakTime(time, instant) && sameSite(point, peakView(instant).site);
      card.ariaCurrent = String(current);
    }
  }

  function previewLocation(point) {
    resetSearch();
    currentMap.interacted = true;
    chooseSite(point);
    showSelection();
  }

  const resetSearch = setupPlaceSearch({
    dialog: map, local, language,
    selectPlace: point => {
      previewLocation(point);
      if (stage.hasAttribute('data-keyboard-open')) mapFocusAfterEditing = done;
      else done.focus({ preventScroll: true });
    },
  });
  stage.addEventListener('dialogkeyboardchange', () => {
    if (stage.hasAttribute('data-keyboard-open') || !mapFocusAfterEditing) return;
    if (map.open && !map.contains(document.activeElement)) mapFocusAfterEditing.focus({ preventScroll: true });
    mapFocusAfterEditing = undefined;
  });

  canvas.addEventListener('click', event => { if (currentMap?.ready) previewLocation(mapPoint(event)); });
  const arrows = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  canvas.addEventListener('keydown', event => {
    if (!currentMap?.ready) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (followsPeaks()) previewLocation(currentMap.point);
      return;
    }
    const arrow = arrows[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 2;
    previewLocation({
      latitude: clamp(currentMap.point.latitude + arrow[0] * step, -90, 90),
      longitude: (currentMap.point.longitude + arrow[1] * step + 540) % 360 - 180,
    });
  });

  return {
    tick(time) { if (map.open) showClock(time); },
  };
}
