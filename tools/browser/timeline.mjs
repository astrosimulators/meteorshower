// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { openViewerSession, instrumentViewer } from './session.mjs';
import { mapReady } from './planning-helpers.mjs';

// Use a fresh emulated touch surface for every orientation. Reusing a
// previously wheel-driven tab can drop multi-touch input after navigation.
export async function checkTimelineZoom({ site }, width, height, language) {
  const session = await openViewerSession(site);
  const { send, evaluate, waitFor, openView } = session;
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const read = selector => evaluate(`(() => {
    const node = document.querySelector('${selector}');
    const box = node.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, value: node.dataset.peak };
  })()`);
  const hash = () => evaluate('Object.fromEntries(new URLSearchParams(location.hash.slice(1)))');
  const ticks = () => evaluate("Number(document.getElementById('night-range').max)");
  const touch = (type, ...points) => send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })),
  });
  async function tap(selector) {
    const point = await read(selector);
    await touch('touchStart', point);
    await touch('touchEnd');
    return point.value;
  }

  try {
    await instrumentViewer(session);
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    await openView(width, height, language, 'perseids&year=2009');
    await waitFor("document.getElementById('startup-screen').hidden");
    await click('#open-showers');
    await click('#shower-options button[aria-current]');
    assert(await evaluate("document.querySelectorAll('dialog[open]').length === 1 && document.getElementById('night-time').open"));
    await waitFor("document.getElementById('night-controls').ariaBusy === 'false'");
    await waitFor("document.querySelector('#night-targets button').style.left !== ''");
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(1))))');
    const labels = await evaluate(`Array.from(document.querySelectorAll('#night-targets button'), b => {
      const { left, right } = b.getBoundingClientRect();
      return { left, right };
    })`);
    assert.equal(labels.length, 3);
    assert(labels.every((box, i) => box.left >= 0 && box.right <= width && (!i || box.left >= labels[i - 1].right)));
    const full = await ticks();
    assert(full >= 3 * 1440);
    // The 2009 Perseids include peaks outside the local observing windows.
    // Check the painted intervals and the spoken hint against the same
    // peak status the location picker uses, even when a peak is selectable.
    const overlay = await evaluate("document.getElementById('night-curve').style.backgroundImage");
    const windows = Array.from(overlay.matchAll(/var\(--observing-window\) ([\d.]+)% ([\d.]+)%/g),
      match => [Number(match[1]), Number(match[2])]);
    assert(windows.length > 0);
    const opening = await hash();
    const live = () => evaluate(`({
      peak: String([...document.querySelectorAll('#night-targets button')].findIndex(b => b.ariaPressed === 'true') + 1),
      utc: engine.MJD2date(engine.observer.utc).toISOString(), fov: engine.core.fov,
    })`);
    for (const n of [1, 3, 2]) {
      const time = await tap(`#night-targets button:nth-child(${n})`);
      const view = await live();
      assert.deepEqual(await hash(), opening);
      assert.equal(view.peak, String(n));
      assert.equal(Date.parse(view.utc), Number(time));
      const result = await evaluate(`({
        position: parseFloat(document.getElementById('night-curve-dot').style.left),
        label: document.querySelector('#night-targets [aria-pressed=true]').title,
        spoken: document.getElementById('night-range').getAttribute('aria-valuetext'),
      })`);
      const available = result.label.split(' · ').length === 2;
      assert.equal(windows.some(([from, to]) => from <= result.position && result.position <= to), available);
      assert.equal(result.spoken.includes(language === 'en' ? 'In observing window' : '可观测时段'), available);
    }
    const previous = await live();
    await tap('#night-zoom');
    assert.equal(await ticks(), 60);
    const graph = await read('#night-curve');
    const point = dx => ({ x: graph.x + graph.width * dx, y: graph.y });
    await touch('touchStart', point(-.1), point(.1));
    await touch('touchMove', point(-.32), point(.32));
    await touch('touchEnd');
    await waitFor("document.getElementById('night-range').max === '30'");
    assert.equal(await ticks(), 30);
    assert.equal(await evaluate(`(() => {
      const curve = document.getElementById('night-curve').style;
      const amber = document.getElementById('night-track').firstElementChild.style;
      return curve.backgroundSize === amber.backgroundSize && curve.backgroundPositionX === amber.backgroundPositionX
        && curve.backgroundImage;
    })()`), overlay, 'Zoom must project the same windows as the amber bar');
    assert.deepEqual(await live(), previous, 'Zoom changed the sky');
    await touch('touchStart', point(0));
    await touch('touchMove', point(.3));
    await touch('touchEnd');
    const preview = await live();
    assert.equal(preview.peak, '0');
    assert.equal(preview.fov, previous.fov);
    assert(Math.abs(Date.parse(preview.utc) - Date.parse(previous.utc) - 9 * 60000) < 1000);
    await click('#night-time .edit-done');
    const scrubbed = await hash();
    assert.equal(scrubbed.utc, preview.utc);
    assert(!('peak' in scrubbed));
    await click('#open-night-time');
    assert.equal(await ticks(), 30);
    await tap('#night-zoom');
    assert.equal(await ticks(), full);
    assert.deepEqual(await hash(), scrubbed, 'Full chart changed the sky');
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: graph.x, y: graph.y, deltaX: 0, deltaY: -100 });
    await waitFor(`Number(document.getElementById('night-range').max) < ${full}`);
    assert.deepEqual(await hash(), scrubbed);
    await click('#night-time .edit-done');
    await click('#open-peak-map');
    await waitFor(mapReady);
    assert.equal(await evaluate("document.getElementById('map-time').dateTime"), scrubbed.utc);
    const amber = await evaluate(`(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--edited)';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    })()`);
    const key = () => evaluate(`[...document.querySelectorAll('#map-peaks > button')].map(row => ({
      name: row.firstElementChild.textContent,
      rate: row.lastElementChild.textContent,
      edited: getComputedStyle(row.lastElementChild.lastElementChild).color === '${amber}',
      label: getComputedStyle(row.lastElementChild).color,
      description: row.getAttribute('aria-label'),
      primary: Boolean(row.querySelector('strong')),
      color: row.style.getPropertyValue('--peak-color'),
      fits: row.scrollWidth <= row.clientWidth + 1 && [...row.children].every(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        const card = row.getBoundingClientRect();
        return text.left >= card.left + 4 && text.right <= card.right - 4;
      }),
    }))`);
    const entries = await key();
    assert.deepEqual(entries.map(row => row.name), [1, 2, 3].map(i => (language === 'en' ? 'Peak ' : '峰值 ') + i));
    assert.deepEqual(entries.map(row => row.rate), ['ZHR ≈120', 'ZHR ≈100', 'ZHR ≈180']);
    assert.deepEqual(entries.map(row => row.primary), [false, false, true]);
    assert.equal(new Set(entries.map(row => row.color)).size, 3);
    assert(entries.every(row => row.color && row.fits && !row.edited));
    await tap('#world-map');
    assert.deepEqual(await key(), entries);
    await tap('#peak-map .edit-done');
    await waitFor("!document.getElementById('peak-map').open");
    const moved = await hash();
    assert.notEqual(moved.lon, scrubbed.lon);
    assert.equal(moved.utc, scrubbed.utc);
    await click('#open-night-time');
    assert.equal((await live()).utc, scrubbed.utc);
    assert.equal(await evaluate("document.querySelectorAll('#night-time .edit-actions button').length"), 2);
    await click('#night-time .edit-done');
    // A maximum edit gives all three legend entries six-digit values.
    // Exercise the dense layout with larger text and the same observer.
    await click('#open-shower-editor');
    await evaluate(`(() => {
      const input = document.getElementById('zhr-slider');
      input.value = input.max;
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
    })()`);
    await click('#shower-editor .edit-done');
    await evaluate("document.documentElement.style.fontSize = '125%'");
    await click('#open-peak-map');
    await waitFor(mapReady);
    const edited = await key();
    assert.deepEqual(edited.map(row => row.rate), ['ZHR ≈133,000', 'ZHR ≈111,000', 'ZHR 200,000']);
    const scaled = language === 'en' ? 'Scaled to edited peak ZHR' : '按修改后的峰值 ZHR 缩放';
    assert(edited.every(row => row.fits && row.edited && row.label !== amber && row.description.includes(scaled)));
    assert.deepEqual(edited.map(row => row.color), entries.map(row => row.color));
    assert.deepEqual(edited.map(row => row.primary), entries.map(row => row.primary));
    const fits = selector => evaluate(`(() => {
      const el = document.querySelector('${selector}');
      return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
    })()`);
    assert(await fits('.map-body'), 'Map should fit at enlarged text size');
    await click('#peak-map .edit-cancel');
    await click('#open-night-time');
    const checkTimeZhr = async () => {
      const label = await evaluate(`(() => {
        const label = document.getElementById('night-zhr');
        const spoken = document.getElementById('night-range').getAttribute('aria-valuetext');
        return [label.textContent, getComputedStyle(label.lastElementChild).color,
          getComputedStyle(label).color, spoken, document.getElementById('night-curve-source').title];
      })()`);
      assert.equal(label[1], amber);
      assert.notEqual(label[2], amber);
      assert(label[3].includes(label[0]) && label[3].includes(scaled) && label[4].includes(scaled));
      return label[0];
    };
    for (const [index, entry] of edited.entries()) {
      await click('#night-targets button:nth-child(' + (index + 1) + ')');
      assert.equal(await checkTimeZhr(), entry.rate);
    }
    await evaluate(`{
      const range = document.getElementById('night-range');
      range.value = Number(range.max) * 0.427;
      range.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    assert.match(await checkTimeZhr(), /^ZHR ≈/);
    assert(await fits('#night-time .dialog-scroll'), 'Time picker should fit at enlarged text size');
    console.log(`Multi-day peak taps, zoom, scrubbing and location change passed · ${width} × ${height} · ${language}`);
    session.verifyResponses();
  } finally {
    await session.close();
  }
}

// Use real WebAssembly and count ownership changes independently of frame
// rate. A cancelled year must release its grid and cannot count as a hit.
export async function checkTimelineCache({ openView, evaluate, waitFor }) {
  await openView(300, 550, 'en', 'perseids&year=2009');
  await waitFor("document.getElementById('startup-screen').hidden");
  await evaluate("document.getElementById('open-night-time').click()");
  await waitFor("document.getElementById('night-controls').ariaBusy === 'false'");
  const result = await evaluate(`(async () => {
    const get = id => document.getElementById(id);
    const field = get('shower-year');
    const busy = () => get('night-controls').ariaBusy === 'true';
    const band = () => get('night-track').style.getPropertyValue('--night-sky-band');
    const original = band();
    const live = new Set();
    let peak = 0;
    const sample = engine._prototype_night_light;
    const free = engine._free;
    engine._prototype_night_light = (...args) => {
      live.add(args[6]);
      live.add(args[7]);
      peak = Math.max(peak, live.size);
      return sample(...args);
    };
    engine._free = pointer => { live.delete(pointer); free(pointer); };
    const change = year => {
      field.value = year;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return busy();
    };
    const finish = async () => {
      while (busy()) await new Promise(requestAnimationFrame);
    };
    try {
      const interrupted = [2010, 2011, 2010, 2009].map(change);
      const restored = band() === original && !live.size;
      for (let year = 2010; year <= 2014; year++) {
        change(year);
        await finish();
      }
      const recent = change(2009);
      change(2015);
      await finish();
      const evicted = change(2010);
      get('night-time').close();
      get('open-night-time').click();
      await finish();
      const retained = !change(2009) && band() === original;
      return { interrupted, restored, recent, evicted, retained, peak, live: live.size };
    } finally {
      engine._prototype_night_light = sample;
      engine._free = free;
      get('night-time').close();
    }
  })()`);
  assert.deepEqual(result, {
    interrupted: [true, true, true, false], restored: true, recent: false, evicted: true,
    retained: true, peak: 2, live: 0,
  });
  console.log('Timeline cache, cancellation, reopen and eviction passed');
}
