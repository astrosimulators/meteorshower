// SPDX-License-Identifier: AGPL-3.0-only
import { annualMarker, firstYear, lastYear, validYear } from '../showers/annual.js';
import { firstNight, lastNight, shiftDate } from '../sky/observing-date.js';
import { annualLabel } from './planning-format.js';

// One stepper for the two kinds of observing period. Keep the native
// fields so mobile browsers can offer their own year list or date picker.
export function setupNightCalendar({ byId, local, language, shower }) {
  let selectYear;
  let selectDate;
  const row = byId('night-calendar');
  const label = row.querySelector('label');
  const previous = byId('calendar-previous');
  const next = byId('calendar-next');
  const years = byId('shower-year');
  const shortcut = byId('calendar-upcoming');
  const dates = byId('night-date');
  dates.min = firstNight;
  dates.max = lastNight;
  let year;
  let date;
  let optionsFor;

  function yearOptions(id) {
    const key = id + language();
    if (key === optionsFor) return;
    const options = [];
    for (let y = firstYear; y <= lastYear; y++) {
      const marker = annualMarker(id, y);
      options.push(new Option(marker ? y + ' · ' + annualLabel(marker, local) : String(y), String(y)));
    }
    years.replaceChildren(...options);
    optionsFor = key;
  }

  function step(delta) {
    if (year) selectYear(year + delta);
    else if (date) selectDate(shiftDate(date, delta));
  }

  previous.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  shortcut.addEventListener('click', () => {
    if (document.activeElement === shortcut) years.focus({ preventScroll: true });
    selectYear(Number(shortcut.value));
  });
  years.addEventListener('change', () => {
    const value = Number(years.value);
    if (year && value !== year && validYear(value)) selectYear(value);
  });
  dates.addEventListener('change', () => {
    if (date && dates.validity.valid && dates.value !== date) selectDate(dates.value);
  });
  dates.addEventListener('blur', () => { if (date) dates.value = date; });

  function refreshUpcoming() {
    if (!year || !shower.current.year) return;
    const { upcoming, isUpcoming } = shower.annualSelection;
    shortcut.value = upcoming;
    shortcut.textContent = local('Go to ', '前往 ') + upcoming;
    shortcut.inert = isUpcoming;
    label.classList.toggle('sr-only', !isUpcoming);
  }

  // Only one editor is open. Move the native controls on entry, never
  // while stepping through years or rotating the device.
  function showCalendar(parent, onYear, onDate, selectedDate) {
    if (row.parentElement !== parent) parent.prepend(row);
    selectYear = onYear;
    selectDate = onDate;
    byId('night-tonight').hidden = !selectedDate;
    year = shower.current.year;
    date = selectedDate;
    row.hidden = !year && !date;
    years.hidden = !year;
    dates.hidden = !date;
    shortcut.hidden = !year;
    if (row.hidden) return;

    // The year label and shortcut share one slot. Keep the native
    // field labeled and the steppers stationary when they swap.
    if (year) {
      yearOptions(shower.id);
      refreshUpcoming();
    }
    const field = year ? years : dates;
    field.value = year ?? date;
    if (date) label.classList.add('sr-only');
    label.htmlFor = field.id;
    label.textContent = year ? local('Year', '年份') : local('Night of', '观测夜晚');
    previous.setAttribute('aria-label', year ? local('Previous year', '上一年') : local('Previous night', '上一晚'));
    next.setAttribute('aria-label', year ? local('Next year', '下一年') : local('Next night', '下一晚'));
    previous.disabled = year ? year === firstYear : date <= firstNight;
    next.disabled = year ? year === lastYear : date >= lastNight;
  }

  return { showCalendar, refreshUpcoming };
}
