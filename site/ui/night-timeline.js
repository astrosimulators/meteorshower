// SPDX-License-Identifier: AGPL-3.0-only
import { calendarYears, formatSolarClock, inCalendar, nightDate, nightSelection, solarTime } from '../sky/observing-date.js';
import { clamp } from '../math.js';
import { aboveHorizon, isPeakTime, minute, universalTimeLabel } from '../sky/observing.js';
import { calendarDateFormatter, estimatedCount, formatHorizontalRadiant, rateStatus,
  setActivityZhr, unavailablePeak, universalClock } from './planning-format.js';
import { bindChartGestures, fraction, instant, span, zoomWindow } from './timeline-window.js';
import { setupPeakTargets } from './peak-targets.js';
import { setupNightChart } from './night-chart.js';

export function setupNightTimeline({ byId, timeline, local, language, shower,
  site, requestEstimate, seek, showCalendar, changeYear, bindEditor, currentRadiant }) {
  const timeButton = byId('open-night-time');
  const timeDialog = byId('night-time');
  const timeRange = byId('night-range');
  const controls = byId('night-controls');
  const drawChart = setupNightChart(byId, local);
  const radiantLegend = byId('night-radiant-label');
  const timeZhr = byId('night-zhr');
  const estimate = byId('night-rate');
  const zoomButton = byId('night-zoom');
  const drawTargets = setupPeakTargets(byId('night-targets'), local);
  let targets;
  let range;
  const nightClock = byId('night-utc');
  const curveSource = byId('night-curve-source');
  const goToNight = byId('night-nearest');
  const observingLabel = byId('night-window-label');
  const body = timeDialog.querySelector('.dialog-scroll');
  const tonight = byId('night-tonight');
  // A steady shower has a freely chosen evening. Keep the requested solar
  // time and speed across dates with shorter nights or lower speed ceilings.
  let evening;
  let night;
  let observing;
  let displayTime;
  let longitude;
  let chart;
  let hasEstimate = false;
  let canEstimate = false;
  let dateFormatter;
  let dayFormatter;

  const radiantUp = () => local('Radiant above horizon', '辐射点在地平线上方');
  const radiantDown = () => local('Radiant below horizon', '辐射点在地平线下方');

  function showRate(text, numeric = false) {
    if (estimate.textContent !== text) estimate.textContent = text;
    estimate.classList.toggle('rate-count', numeric);
  }

  function showTime(time) {
    // A site change can put a custom shower in daylight. Only the slider
    // stops at the night boundary. The clocks and radiant follow the sky.
    displayTime = time;
    const outside = time < night.start || time > night.end;
    goToNight.hidden = !evening || !outside;
    if (!evening) {
      for (const button of byId('night-targets').children) {
        const atPeak = isPeakTime(time, Number(button.dataset.peak));
        if (button.ariaPressed !== String(atPeak)) button.ariaPressed = String(atPeak);
      }
    }
    const date = new Date(time);
    const day = dayFormatter.format(time);
    const clock = universalClock(date);
    byId('night-time-scale').textContent = universalTimeLabel(date);
    byId('night-date-label').textContent = day;
    nightClock.textContent = clock.slice(0, 5);
    nightClock.title = dateFormatter.format(time) + ' ' + clock;
    const solarDay = dayFormatter.format(solarTime(time, longitude));
    const solar = formatSolarClock(time, longitude);
    const offset = solarDay === day ? '' : (longitude < 0 ? ' −1' : ' +1') + local('d', '天');
    const localClock = byId('night-local-time');
    localClock.textContent = local('Solar time ', '地方平太阳时 ') + solar + offset;
    localClock.title = solarDay + ' ' + solar + ' ' + local('local mean solar time', '地方平太阳时');
    const position = fraction(range, time);
    timeRange.value = Math.round(position * Number(timeRange.max));
    const sky = chart.showSky(time);
    const direction = currentRadiant();
    const above = aboveHorizon(direction[2]);
    const coordinates = formatHorizontalRadiant(direction, local);
    radiantLegend.title = coordinates;
    // Keep a valid estimate visible until the next rendered sky sample
    // replaces it. Clear it on opening or crossing the geometric horizon.
    const zhr = shower.rateAt(time);
    const status = rateStatus(direction[2], zhr, local, true);
    // The estimate follows the live sky, even when a custom night slider
    // is parked at sunset or sunrise during daylight.
    canEstimate = !status;
    if (!canEstimate) hasEstimate = false;
    if (!hasEstimate) showRate(status || '—');
    const details = [day, clock, localClock.title];
    if (!evening) {
      details.push(setActivityZhr(timeZhr, shower, time, language(), local, zhr));
      chart.mark(position, zhr);
      if (observing.some(([start, end]) => start <= time && time <= end)) {
        details.push(local('In observing window', '可观测时段'));
      }
    }
    details.push(sky, above ? radiantUp() : radiantDown(), coordinates);
    timeRange.setAttribute('aria-valuetext', details.join(' · '));
  }

  function selectYear(year) {
    changeYear(year);
    renderNight();
  }

  function applyTime(time) {
    seek(new Date(time), evening?.requestedSpeed);
  }

  function selectDate(date) {
    if (!evening || date === evening.date) return;
    evening.date = date;
    const plan = timeline(bandsReady, evening);
    applyTime(plan.time);
    renderWindow(plan);
  }

  tonight.addEventListener('click', () => selectDate(nightDate(Date.now(), longitude)));

  function renderNight() {
    dateFormatter = calendarDateFormatter(language());
    dayFormatter = new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric', timeZone: 'UTC' });
    longitude = site().longitude;
    const plan = timeline(bandsReady);
    const { hasPeaks } = shower;
    observingLabel.hidden = zoomButton.hidden = curveSource.hidden = !hasPeaks;
    goToNight.hidden = true;
    timeDialog.querySelector('.night-curve').hidden = !hasPeaks;
    evening = hasPeaks ? null : { ...nightSelection(plan.time, longitude), requestedSpeed: shower.current.speed };
    renderWindow(plan);
  }

  function project(next) {
    range = next;
    chart.project(range);
    timeRange.max = Math.max(1, Math.round(span(range) / minute));
    renderEndpoints();
    if (evening) return;
    drawTargets(targets, range, shower.activity.peak);
    // A shared link can point to a date outside the activity chart.
    if (outsideEvent()) {
      zoomButton.textContent = local('Show peak', '前往峰值');
      return;
    }
    zoomButton.textContent = range === night ? local('Zoom in', '放大') : local('Full chart', '全览');
  }

  function zoom(duration) {
    if (!night || evening) return;
    const next = zoomWindow(night, displayTime, duration);
    if (range.start === next.start && range.end === next.end) return;
    project(next);
    const position = fraction(range, displayTime);
    timeRange.value = Math.round(position * Number(timeRange.max));
    chart.mark(position, shower.rateAt(displayTime));
  }

  function outsideEvent() {
    return range === night && !targets.some(({ date }) => date >= night.start && date <= night.end);
  }

  zoomButton.addEventListener('click', () => {
    if (outsideEvent()) jump(shower.activity.peak);
    else zoom(range === night ? 60 * minute : span(night));
  });

  function renderEndpoints() {
    const { start, end } = range;
    const crossesMidnight = !evening || dayFormatter.format(start) !== dayFormatter.format(end);
    const first = !evening ? '' : night.continuous ? local('From', '开始') : local('Sunset', '日落');
    const last = !evening ? '' : night.continuous ? local('To', '结束') : local('Sunrise', '日出');
    function endpoint(id, label, time) {
      const element = byId(id);
      const clock = document.createElement('span');
      clock.textContent = new Date(time).toISOString().slice(11, 16);
      element.replaceChildren(crossesMidnight ? label + ' ' + dayFormatter.format(time) : label, ' ', clock);
    }
    endpoint('night-start', first, start);
    endpoint('night-end', last, end);
  }

  function bandsReady() {
    if (!timeDialog.open) return;
    chart.refine();
    controls.ariaBusy = 'false';
  }

  function renderWindow(plan) {
    hasEstimate = false;
    showCalendar(body, selectYear, selectDate, evening?.date);
    const retain = plan.night === night && range && plan.time >= range.start && plan.time <= range.end;
    night = plan.night;
    targets = plan.peaks.map(peak => ({
      ...peak, reason: unavailablePeak(peak, site(), local),
    }));
    controls.inert = !night;
    observing = plan.bands?.observing;
    if (!evening) {
      observingLabel.textContent = observing.length ? local('Viewing window', '可观测时段') : local('No window here', '此处无可观测时段');
      observingLabel.classList.toggle('unavailable', !observing.length);
    }
    chart = night ? drawChart(shower, plan) : undefined;
    controls.ariaBusy = String(Boolean(plan.bands?.resolve));
    const unavailable = byId('night-unavailable');
    unavailable.hidden = Boolean(night);
    if (night) {
      project(retain ? range : night);
      showTime(plan.time);
    } else {
      goToNight.hidden = true;
      unavailable.textContent = inCalendar(evening.date)
        ? local('The Sun stays up. Choose a different date or location.', '此处为极昼，请选择其他日期或地点。')
        : local(`Choose a local night in ${calendarYears}.`, `请选择 ${calendarYears} 年内的当地夜晚。`);
    }
  }

  bindEditor(timeButton, timeDialog, {
    beforeOpen: renderNight,
    afterOpen: requestEstimate,
    afterClose() { controls.ariaBusy = 'false'; },
  });

  function selectTime(time) {
    if (evening) evening.solarTime = nightSelection(time, longitude).solarTime;
    applyTime(time);
    showTime(time);
  }

  const scrub = position => selectTime(instant(range, position, Number(timeRange.max)));
  timeRange.addEventListener('input', () => scrub(Number(timeRange.value) / Number(timeRange.max)));

  timeRange.addEventListener('change', requestEstimate);
  timeRange.addEventListener('pointercancel', requestEstimate);

  function jump(time) {
    if (time < night.start || time > night.end) {
      applyTime(time);
      renderNight();
    } else {
      project(time < range.start || time > range.end ? zoomWindow(night, time, span(range)) : range);
      selectTime(time);
    }
    requestEstimate();
  }
  bindChartGestures(byId('night-curve'), { scrub, commit: requestEstimate, zoom, duration: () => span(range) });
  byId('night-targets').addEventListener('click', event => {
    const button = event.target.closest('[data-peak]');
    if (button) jump(Number(button.dataset.peak));
  });
  goToNight.addEventListener('click', () => {
    selectTime(clamp(displayTime, night.start, night.end));
    requestEstimate();
    timeRange.focus();
  });
  return {
    get needsEstimate() { return timeDialog.open && night && canEstimate; },
    tick(date) {
      if (!timeDialog.open || !night) return;
      const time = +date;
      if (time > night.end || time < night.start) return renderNight();
      if (time > range.end || time < range.start) project(zoomWindow(night, time, span(range)));
      showTime(time);
    },
    setEstimatedRate(rate, altitude, zhr) {
      const status = rateStatus(altitude, zhr, local, true);
      hasEstimate = !status;
      showRate(status || estimatedCount(rate, language()).text, hasEstimate);
    },
  };
}
