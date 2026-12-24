// SPDX-License-Identifier: AGPL-3.0-only
import { aboveHorizon, isPeakTime, peakObstruction, universalTimeLabel } from '../sky/observing.js';
import { altitudeOf } from '../sky/observing-conditions.js';
import { radians } from '../math.js';

const calendarDate = { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
export const calendarDateFormatter = language => new Intl.DateTimeFormat(language, calendarDate);

const annualLabels = {
  strong: ['Strong peak', '强峰'],
  double: ['Double peak', '双峰'],
  outburst: ['Outburst', '爆发'],
  forecast: ['Forecast', '预测'],
};

export function peakName(index, local) {
  return local('Peak ' + (index + 1), '峰值 ' + (index + 1));
}

export function annualLabel(marker, local) {
  return local(...annualLabels[marker]);
}

// The editor and timeline update throughout a drag. Reuse the formatter
// while keeping separate rounding rules for peak ZHR and the in-view estimate.
const rateFormats = new Map();
function formatRate(value, language) {
  if (!rateFormats.has(language)) {
    rateFormats.set(language, new Intl.NumberFormat(language, { maximumFractionDigits: 1 }));
  }
  return rateFormats.get(language).format(value);
}

export function formatActivityZhr(zhr, approximate, language) {
  if (zhr > 0 && zhr < 0.1) return '<0.1';
  if (zhr === 0) return '0';
  const value = approximate ? Number(zhr.toPrecision(3)) : zhr;
  return (approximate ? '≈' : '') + formatRate(value, language);
}

// Keep the number mounted while scrubbing. Only an edited maximum is
// exact. Secondary peaks and points between peaks are still estimates.
export function setZhr(element, value, language, { edited, primary = true, prefix = 'ZHR ' }) {
  const text = formatActivityZhr(value, !edited || !primary, language);
  let number = element.lastElementChild;
  if (!number) {
    number = document.createElement('span');
    element.replaceChildren(prefix, number);
  } else if (element.firstChild.data !== prefix) {
    element.firstChild.data = prefix;
  }
  if (number.textContent !== text) number.textContent = text;
  number.classList.toggle('edited-zhr', edited);
  return prefix + text;
}

export function describeActivity(label, shower, local) {
  return shower.isModified('zhr')
    ? label + local(' · Scaled to edited peak ZHR', ' · 按修改后的峰值 ZHR 缩放')
    : label;
}

export function setActivityZhr(element, shower, time, language, local, zhr = shower.rateAt(time)) {
  const primary = isPeakTime(time, shower.activity.peak);
  const label = setZhr(element, primary ? shower.current.zhr : zhr, language, {
    edited: shower.isModified('zhr'), primary,
  });
  return describeActivity(label, shower, local);
}

// Keep the cause of a zero estimate independent of the surface that
// describes it. Compact views have room for a shorter status and units.
export function rateStatus(altitude, zhr, local, compact = false) {
  if (!zhr) return compact ? local('No activity', '无活动') : local('No shower activity', '当前无流星雨活动');
  if (!aboveHorizon(altitude)) return compact ? local('Radiant down', '辐射点已落') : local('Radiant below horizon', '辐射点在地平线下方');
  return '';
}

export function estimatedCount(rate, language) {
  const rounded = Number(rate.toPrecision(2));
  const approximate = rate >= 0.1;
  const count = rate < 0.1 ? '<0.1' : formatRate(rounded, language);
  return { count, approximate, singular: rounded === 1, text: approximate ? '≈ ' + count : count };
}

// Keep the count mounted separately from localized units and status text.
// Only the number reflects parameter edits, even when rounding hides a change.
function setRateCaption(element, prefix, count = '', suffix = '') {
  const caption = element.parentElement;
  if (caption.textContent === prefix + count + suffix) return;
  element.textContent = count;
  caption.replaceChildren(prefix, element, suffix);
}

export function setRateInView(element, rate, altitude, zhr, local, language, expanded = false) {
  const status = rateStatus(altitude, zhr, local);
  if (status) return setRateCaption(element, status);
  const { approximate, count, text, singular } = estimatedCount(rate, language);
  if (expanded) {
    const prefix = local('', approximate ? '当前视野内每分钟约可见 ' : '当前视野内每分钟可见 ');
    const units = singular ? ' meteor' : ' meteors';
    return setRateCaption(element, prefix, local(text, count), local(units + ' per minute in this view', ' 颗流星'));
  }
  if (!approximate) {
    return setRateCaption(element, local('', '每 10 分钟不足 '), local('< 1', '1'), local(' meteor per 10 min', ' 颗'));
  }
  const unit = singular ? ' meteor/min in view' : ' meteors/min in view';
  setRateCaption(element, '', text, local(unit, ' 颗/分钟 · 视野内'));
}

export function universalClock(date) {
  return date.toISOString().slice(11, 16) + ' ' + universalTimeLabel(date);
}

export function unavailablePeak(peak, site, local) {
  switch (peakObstruction(peak, site)) {
    case 'daylight': return local('Daylight at peak', '峰值时是白天');
    case 'below': return local('Radiant below horizon', '辐射点在地平线下方');
    case 'twilight': return local('Twilight at peak', '峰值时天还太亮');
    default: return '';
  }
}

export function formatCoordinates(latitude, longitude, language) {
  const degrees = value => Math.abs(value).toLocaleString(language, { maximumFractionDigits: 2 });
  return `${degrees(latitude)}°${latitude < 0 ? 'S' : 'N'}, ${degrees(longitude)}°${longitude < 0 ? 'W' : 'E'}`;
}

const bearings = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const bearingsZh = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

// Custom showers store both ICRF coordinates in degrees. Wrap after
// rounding so a radiant just west of the origin never reads 360.0°.
export function formatEquatorialRadiant({ ra, dec }, local) {
  const rightAscension = ((Math.round(ra * 10) / 10) % 360).toFixed(1);
  const absoluteDec = (Math.round(Math.abs(dec) * 10) / 10).toFixed(1);
  const sign = absoluteDec === '0.0' ? '' : dec < 0 ? '−' : '+';
  return local('RA', '赤经') + ' ' + rightAscension + '° · ' + local('Dec', '赤纬') + ' ' + sign + absoluteDec + '°';
}

function radiantPosition(direction, local) {
  const altitude = Math.round(altitudeOf(direction) / radians);
  const [north, east] = direction;
  // No horizontal bearing exists at the zenith or nadir.
  if (Math.hypot(north, east) < 1e-12) return { altitude, azimuth: null, compass: '' };
  const bearing = (Math.atan2(east, north) / radians + 360) % 360;
  const compass = local(bearings, bearingsZh)[Math.round(bearing / 45) % 8];
  return { altitude, azimuth: Math.round(bearing) % 360, compass };
}

export function formatHorizontalRadiant(direction, local) {
  const { altitude, azimuth, compass } = radiantPosition(direction, local);
  const height = altitude < 0 ? '−' + Math.abs(altitude) : String(altitude);
  const bearing = azimuth === null ? '—' : azimuth + '° ' + compass;
  return local('Alt', '高度') + ' ' + height + '° · ' + local('Az', '方位') + ' ' + bearing;
}

export function hiddenRadiantHint(direction, blocked, local) {
  const { altitude, compass } = radiantPosition(direction, local);
  const horizon = compass ? local(compass + ' horizon', compass + '方地平线') : local('horizon', '地平线');
  const reason = blocked === 'terrain'
    ? local(`The current radiant is hidden by terrain to the ${compass}.`, `当前辐射点被${compass}方的地景遮挡。`)
    : altitude === 0
      ? local(`The current radiant is at the ${horizon}.`, `当前辐射点在${horizon}附近。`)
      : local(`The current radiant is ${-altitude}° below the ${horizon}.`, `当前辐射点在${horizon}下方 ${-altitude}°。`);
  return reason + local(' Tap the sky to choose a new one.', '请点选天空中的新位置。');
}
