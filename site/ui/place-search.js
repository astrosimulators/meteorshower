// SPDX-License-Identifier: AGPL-3.0-only
import { loadPlaces, normalizeQuery, observingSites, placeArea, placeName, searchPlaces } from './place-catalog.js';

export function setupPlaceSearch({ dialog, local, language, selectPlace }) {
  const input = document.getElementById('map-search');
  const field = input.closest('.map-search-field');
  const popup = document.getElementById('map-search-popup');
  const list = document.getElementById('map-search-results');
  const status = document.getElementById('map-search-status');
  let index;
  let revision = 0;
  let results = [];
  let active = -1;

  function dismiss() {
    revision += 1;
    results = [];
    active = -1;
    popup.hidden = true;
    list.replaceChildren();
    status.textContent = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function showStatus(message) {
    status.classList.remove('sr-only');
    status.textContent = message;
    popup.hidden = false;
  }

  // With the keyboard up, results scroll in the search area beneath a sticky
  // input. Otherwise only the suggestion popup should move.
  function revealResult() {
    if (!results.length) return;
    const keyboard = dialog.closest('[data-keyboard-open]');
    const scroller = keyboard ? popup.closest('.map-search') : popup;
    if (active < 0) scroller.scrollTop = 0;
    const bounds = scroller.getBoundingClientRect();
    const top = keyboard ? field.getBoundingClientRect().bottom : bounds.top;
    const result = list.children[Math.max(0, active)].getBoundingClientRect();
    if (result.top < top) scroller.scrollTop += result.top - top;
    else if (result.bottom > bounds.bottom) scroller.scrollTop += result.bottom - bounds.bottom;
  }

  async function search() {
    dismiss();
    const query = normalizeQuery(input.value);
    if (document.activeElement !== input || !query) return;
    const request = revision;
    if (!index) {
      showStatus(local('Loading places…', '正在加载地点…'));
      const places = await loadPlaces();
      if (request !== revision || !dialog.open || document.activeElement !== input) return;
      if (places) index = places.concat(observingSites);
    }
    results = searchPlaces(index ?? observingSites, query);
    if (!results.length) {
      showStatus(index ? local('No matching places.', '没有找到匹配的地点。')
        : local('City search unavailable. Try again or use the map.', '城市搜索暂不可用。请重试或点选地图。'));
      return;
    }
    status.classList.add('sr-only');
    status.textContent = local(`${results.length} results available.`, `找到 ${results.length} 个结果。`);
    const options = results.map((place, index) => {
      const option = document.createElement('li');
      option.id = `map-search-option-${index}`;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const name = document.createElement('span');
      name.textContent = placeName(place, language());
      const region = document.createElement('small');
      const area = placeArea(place, local).join(' · ');
      option.append(name);
      if (area) {
        region.textContent = area;
        option.append(region);
      }
      return option;
    });
    list.replaceChildren(...options);
    popup.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    revealResult();
  }

  function select(index) {
    const place = results[index];
    if (!place) return;
    input.blur();
    const { id, latitude, longitude } = place;
    selectPlace({ placeId: id, latitude, longitude, elevation: place.elevation });
  }

  input.addEventListener('compositionstart', dismiss);
  input.addEventListener('input', event => { if (!event.isComposing) search(); });
  input.addEventListener('compositionend', search);
  input.addEventListener('focus', search);
  input.addEventListener('click', () => { if (popup.hidden) search(); });
  input.addEventListener('blur', dismiss);
  dialog.parentElement.addEventListener('dialogkeyboardchange', revealResult);
  dialog.parentElement.addEventListener('dialoglayoutchange', () => {
    if (input.disabled) dismiss();
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      dismiss();
    } else if (event.key === 'Enter' && results.length) {
      event.preventDefault();
      select(Math.max(0, active));
    } else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      list.children[active]?.setAttribute('aria-selected', 'false');
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 ? (step > 0 ? 0 : results.length - 1) : (active + step + results.length) % results.length;
      const option = list.children[active];
      option.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', option.id);
      revealResult();
    }
  });
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => select(Number(event.target.closest('[role="option"]')?.dataset.index)));
  // Rotation may hide the field. Only a new pin or session clears the query.
  return function resetSearch() {
    input.value = '';
    dismiss();
  };
}
