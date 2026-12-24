// SPDX-License-Identifier: AGPL-3.0-only
import { planningPoint, sameSite } from '../sky/observing-planner.js';
import { setupNightCalendar } from './night-calendar.js';
import { setupNightTimeline } from './night-timeline.js';
import { setupPeakMap } from './peak-map.js';
import { setupSkyHeader } from './sky-header.js';

// Coordinate the two views of the same observation. The session owns
// changes to site, year and time, including what Cancel restores.
export function setupObservingControls({ byId, local, language, shower, session,
  notices, currentRadiant, bindEditor, updateInputs, requestEstimate }) {
  const site = session.planningSite;
  const header = setupSkyHeader({ byId, language, site });
  const calendar = setupNightCalendar({ byId, local, language, shower });
  const common = { byId, local, language, shower, site, bindEditor, showCalendar: calendar.showCalendar };
  const location = byId('open-peak-map');
  const time = byId('open-night-time');

  function refreshHeader() {
    header.updateLocation();
    header.updateClock(session.date());
  }

  function refresh() {
    refreshHeader();
    location.title = shower.hasPeaks ? local('Peak map', '峰值观测地图') : local('Location', '观测地点');
    location.setAttribute('aria-label', location.title);
    time.title = shower.current.year ? local('Year and time', '年份和时间')
      : shower.hasPeaks ? local('Activity and time', '活动曲线和时间') : local('Date and time', '日期和时间');
    time.setAttribute('aria-label', time.title);
  }

  function previewSite() {
    notices.clear();
    refreshHeader();
    requestEstimate();
  }

  function changeYear(year, source) {
    session.changeYear(year, source);
    updateInputs();
    previewSite();
  }

  const map = setupPeakMap({
    ...common, getPeaks: session.planner.peaks, date: session.date,
    changeYear: year => changeYear(year, 'map'),
    followsPeaks: () => session.followsPeaks,
    peakView: session.planner.peakView,
    choosePeak(instant) {
      session.viewPeak(instant);
      previewSite();
    },
    chooseSite(point) {
      session.changeLocation(point);
      previewSite();
    },
  });
  const timeline = setupNightTimeline({
    ...common, timeline: session.planner.timeline, requestEstimate, currentRadiant,
    changeYear: year => changeYear(year, 'timeline'),
    seek(instant, speed) {
      session.changeTime(instant, speed);
      notices.clear();
      header.updateClock(session.date());
    },
  });

  return {
    timeline, refresh, refreshUpcoming: calendar.refreshUpcoming, stop: header.stop,
    get timestamp() { return header.timestamp; },
    tick(date) {
      if (!header.updateClock(date)) return;
      map.tick(date);
      timeline.tick(date);
    },
    announceSite(previous) {
      if (sameSite(planningPoint(previous), site())) return;
      notices.showSite(local('Site changed to ', '观测地点已切换至') + header.siteName);
    },
    setEnabled(enabled) {
      location.disabled = time.disabled = !enabled;
    },
  };
}
