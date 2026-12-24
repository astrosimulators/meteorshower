// SPDX-License-Identifier: AGPL-3.0-only
import { calendarDateFormatter, formatCoordinates, universalClock } from './planning-format.js';
import { loadPlaces, observingSites, onPlacesReady, placeById, placeName } from './place-catalog.js';

export function setupSkyHeader({ byId, language, site }) {
  const status = byId('sky-status');
  const clock = byId('sky-clock');
  const clockDate = byId('sky-clock-date');
  const clockTime = byId('sky-clock-time');
  const captions = [status, byId('map-location'), byId('night-location')];
  let dateFormat;

  function siteName({ latitude, longitude, placeId }) {
    const locale = language();
    const place = placeById(placeId);
    if (place && place.latitude === latitude && place.longitude === longitude) return placeName(place, locale);
    const named = observingSites.find(site => latitude === site.latitude && longitude === site.longitude);
    return named ? placeName(named, locale) : formatCoordinates(latitude, longitude, locale);
  }

  // The session owns the point. A late catalog response must resolve the
  // current selection, even during a preview or after Cancel.
  function renderLocation(point = site()) {
    const name = siteName(point);
    for (const caption of captions) {
      if (caption.textContent !== name) caption.textContent = caption.title = name;
    }
    status.hidden = false;
  }

  const unsubscribe = onPlacesReady(renderLocation);

  function updateLocation() {
    const point = site();
    renderLocation(point);
    if (point.placeId && !placeById(point.placeId)) void loadPlaces();
  }

  function updateClock(date) {
    const minute = date.toISOString().slice(0, 16);
    const locale = language();
    if (clock.dateTime === minute + 'Z' && clock.lang === locale) return false;
    if (!dateFormat || clock.lang !== locale) dateFormat = calendarDateFormatter(locale);
    clock.dateTime = minute + 'Z';
    clock.lang = locale;
    clockDate.textContent = dateFormat.format(date);
    clockTime.textContent = universalClock(date);
    clock.hidden = false;
    return true;
  }

  return {
    updateLocation, updateClock,
    get siteName() { return status.textContent; },
    get timestamp() { return clock.dateTime; },
    stop: unsubscribe,
  };
}
