// SPDX-License-Identifier: AGPL-3.0-only
import { loadDialogResource } from '../resources.js';
import { sites } from '../sky/observing-sites.js';
import { chinese } from './locale.js';

const maxResults = 6;
let catalogRequest;
let catalogById;
const listeners = new Set();

export function onPlacesReady(listener) {
  if (!catalogById) listeners.add(listener);
  return () => listeners.delete(listener);
}

export const normalizeQuery = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function placeName(place, language) {
  return language === chinese ? place.chineseName : place.name;
}

export const observingSites = Object.values(sites).map(site => ({
  ...site, names: [normalizeQuery(site.name), normalizeQuery(site.chineseName)], qualifiers: [],
}));

export function placeArea(place, local) {
  if (!place.region) return [local('Observing site', '预设观测点')];
  const region = local(place.region.en, place.region.zh);
  const admin = place.names.includes(normalizeQuery(place.admin)) ? '' : local(place.admin, place.adminZh);
  return [admin, region].filter(Boolean);
}

function indexPlaces(rows) {
  const enRegions = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
  const zhRegions = new Intl.DisplayNames(chinese, { type: 'region', fallback: 'none' });
  const regions = new Map();
  return rows.map(([id, latitude, longitude, name, chineseName, admin, region, aliases = [], adminZh = admin]) => {
    if (!regions.has(region)) {
      const code = /^[A-Z]{2}$/.test(region);
      const en = (code && enRegions.of(region)) || region;
      const zh = (code && zhRegions.of(region)) || en;
      const alias = { GB: 'UK', US: 'USA' }[region] ?? '';
      regions.set(region, { en, zh, terms: normalizeQuery(`${en} ${zh} ${code ? region : ''} ${alias}`) });
    }
    const labels = regions.get(region);
    const names = [...new Set([name, chineseName, ...aliases].map(normalizeQuery))];
    return {
      id, latitude, longitude, name, chineseName, admin, adminZh, region: labels, names,
      qualifiers: `${normalizeQuery(admin)} ${normalizeQuery(adminZh)} ${labels.terms}`.trim().split(/ +/),
    };
  });
}

export function loadPlaces() {
  catalogRequest ??= loadDialogResource('skydata/places.json').then(rows => {
    const places = indexPlaces(rows);
    catalogById = new Map(places.map(place => [place.id, place]));
    for (const listener of listeners) listener();
    listeners.clear();
    return places;
  }).catch(() => {
    // Coordinates and preset sites work without the city file. Let the
    // next search retry instead of caching a failed request.
    catalogRequest = undefined;
    return null;
  });
  return catalogRequest;
}

export function placeById(id) {
  return catalogById?.get(id);
}

function matchRank(name, query, terms, qualifiers) {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  // Split only plausible multi-word matches (e.g. "san fr" or "paris tx").
  if (terms.length > 1 && name.startsWith(terms[0])) {
    const words = name.split(' ');
    let index = 1;
    while (index < terms.length && words[index]?.startsWith(terms[index])) index++;
    if (index === terms.length) return 2;
    if (index === words.length &&
        terms.slice(index).every(term => qualifiers.some(word => word.startsWith(term)))) return 3;
  }
  return name.includes(query) ? 4 : Infinity;
}

export function searchPlaces(places, query) {
  const terms = query.split(' ');
  const buckets = Array.from({ length: 5 }, () => []);
  for (const place of places) {
    let rank = Infinity;
    for (const name of place.names) {
      rank = Math.min(rank, matchRank(name, query, terms, place.qualifiers));
      if (rank === 0) break;
    }
    const bucket = buckets[rank];
    if (bucket?.length < maxResults) bucket.push(place);
    if (buckets[0].length === maxResults) break;
  }
  return buckets.flat().slice(0, maxResults);
}
