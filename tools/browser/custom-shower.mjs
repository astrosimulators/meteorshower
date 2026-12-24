// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { checkNightCalendar, mapReady, pickMapPoint } from './planning-helpers.mjs';

export async function checkRadiantCursor({ send, evaluate, openView, waitFor }, width, height, language) {
  await openView(width, height, language, 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  const click = id => evaluate(`document.getElementById('${id}').click()`);
  const center = id => evaluate(`(() => {
    const b = document.getElementById('${id}').getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  })()`);
  const mouse = (type, point, buttons = 0) => send('Input.dispatchMouseEvent', {
    type, ...point, buttons, button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
    clickCount: type === 'mouseMoved' ? 0 : 1,
  });
  const tap = async point => {
    await mouse('mousePressed', point, 1);
    await mouse('mouseReleased', point);
  };
  const cursor = "getComputedStyle(document.getElementById('stel-canvas')).cursor";
  const pencil = "document.getElementById('edit-radiant').checkVisibility({ visibilityProperty: true })";
  const closed = "document.getElementById('radiant-picker').hidden";
  await mouse('mouseMoved', await center('radiant-marker'));
  assert.equal(await evaluate(cursor), 'grab', 'Preset radiant');
  await click('open-showers');
  await click('new-custom');
  await tap(await center('stel-canvas'));
  await waitFor("!document.getElementById('set-radiant').disabled");
  await click('set-radiant');
  // The mouse hasn't moved since placement. Wait for the custom sky to render.
  await waitFor(`${pencil} && ${cursor} === 'pointer'`);

  const fill = () => evaluate("getComputedStyle(document.getElementById('edit-radiant')).backgroundColor");
  for (const id of ['radiant-marker', 'radiant-name', 'edit-radiant']) {
    const point = await center(id);
    await mouse('mouseMoved', point);
    assert.equal(await evaluate(cursor), 'pointer', id);
    await tap(point);
    assert.equal(await evaluate(cursor), 'crosshair');
    await click('cancel-radiant');
    await waitFor(`${pencil} && ${cursor} === 'pointer'`);

    // The same target must hand off to the sky through a full drag.
    const before = await evaluate('engine.observer.yaw');
    const hover = await fill();
    await mouse('mousePressed', point, 1);
    const pressed = await fill();
    assert.notEqual(pressed, hover);
    for (const dx of [10, 25, 45]) {
      await mouse('mouseMoved', { x: point.x + dx, y: point.y }, 1);
      assert.equal(await evaluate(cursor), 'grabbing');
      const idle = await fill();
      assert.notEqual(idle, pressed);
      assert.notEqual(idle, hover);
    }
    await waitFor(`Math.abs(engine.observer.yaw - ${before}) > 0.001`);
    await mouse('mouseReleased', { x: point.x + 45, y: point.y });
    assert(await evaluate(closed), 'Dragging from ' + id + ' must not start editing');
    await mouse('mouseMoved', { x: width / 4, y: height / 2 });
    assert.equal(await evaluate(cursor), 'grab');
  }
  console.log('Desktop radiant hover, click and pan passed · ' + language);
}

// Define the reference direction in the local sky so the fixture does not
// depend on a particular observer, date or the engine's astrometry tables.
export async function checkRadiantEditing({ send, evaluate, openView, waitFor }, width, height, language) {
  await openView(width, height, language, 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  const edit = () => evaluate(`document.getElementById('open-shower-editor').click();
    document.getElementById('change-radiant').click()`);
  const cancel = () => evaluate("document.getElementById('cancel-radiant').click(); document.querySelector('#shower-editor .edit-cancel').click()");
  const camera = () => evaluate(`[engine.observer.yaw, engine.observer.pitch, engine.observer.roll, engine.core.fov]
    .map(n => n.toFixed(8))`);
  const marker = "document.getElementById('radiant-marker')";
  const visible = marker + '.checkVisibility({visibilityProperty:true})';
  const centered = `${visible} && (() => {
    const { x, y } = ${marker}.getBoundingClientRect();
    return Math.hypot(x - innerWidth / 2, y - innerHeight / 2) < 1;
  })()`;
  async function setRadiant(az, alt, camera = {}) {
    const url = await evaluate(`(async () => {
      const { direction, radians } = await import('./math.js');
      const [x, y, z] = engine.convertFrame(engine.observer, 'OBSERVED_GEOM', 'ICRF',
        direction(${az} * radians, ${alt} * radians));
      const url = new URL(location.href);
      const params = new URLSearchParams(url.hash.slice(1));
      // Keep the observer and camera, discard the Leonids map selection.
      params.delete('follow');
      const fields = { shower: 'custom', 'radiant-ra': (Math.atan2(y, x) / radians + 360) % 360,
        'radiant-dec': Math.atan2(z, Math.hypot(x, y)) / radians, zhr: 1000, speed: 11, r: 2,
        az: 120, alt: 48, roll: 7, fov: 48, panorama: 'high-tatras', ...${JSON.stringify(camera)} };
      for (const [key, value] of Object.entries(fields)) params.set(key, value);
      url.hash = params;
      return url.href;
    })()`);
    await send('Page.navigate', { url });
    await waitFor("location.hash.startsWith('#shower=custom&') && !document.getElementById('change-radiant').hidden");
    await delay(100);
  }

  // First behind a High Tatras ridge, then below the geometric horizon.
  for (const [az, alt, message] of [[315, 2, language === 'en' ? 'terrain' : '地景'],
    [45, -12, language === 'en' ? '12° below the NE horizon' : '东北方地平线下方 12°']]) {
    await setRadiant(az, alt, { az, alt });
    const original = await camera();
    assert(!await evaluate(visible));
    await evaluate("document.getElementById('open-night-time').click()");
    const label = await evaluate("document.getElementById('night-radiant-label').title");
    const expected = language === 'en' ? ['Alt 2° · Az 315° NW', 'Alt −12° · Az 45° NE']
      : ['高度 2° · 方位 315° 西北', '高度 −12° · 方位 45° 东北'];
    assert.equal(label, expected[alt > 0 ? 0 : 1]);
    await evaluate("document.getElementById('night-time').close()");
    await edit();
    await waitFor(`document.getElementById('radiant-help').textContent.includes('${message}')`);
    await delay(470);
    assert(!await evaluate(visible));
    assert.deepEqual(await camera(), original);
    await cancel();
  }

  // A visible point beneath the instructions needs the same treatment as
  // an off-screen one. An unobstructed point should not move at all.
  await setRadiant(129, 48);
  const clear = await camera();
  await edit();
  await delay(470);
  assert(await evaluate(visible));
  assert.deepEqual(await camera(), clear);
  await cancel();
  await setRadiant(120, width < height ? 60 : 67, { alt: width < height ? 21 : 48, roll: 0 });
  await edit();
  await waitFor(centered);
  await cancel();

  await setRadiant(309, 57);
  const before = await camera();
  const hash = await evaluate('location.hash');
  await edit();
  await delay(110);
  await cancel();
  await delay(470);
  assert.deepEqual(await camera(), before, 'Cancel must stop an active pan');
  await edit();
  await waitFor(centered);
  assert.deepEqual((await camera()).slice(2), before.slice(2), 'Keep roll and zoom');
  assert(await evaluate("document.getElementById('set-radiant').disabled"));
  assert.equal(await evaluate('location.hash'), hash);
  await cancel();
  assert.deepEqual(await camera(), before);
  assert.equal(await evaluate('location.hash'), hash);
  // A queued calendar close must not report a speed clamp against an
  // unrelated incoming shower with a lower entry speed.
  await setRadiant(129, 48, { speed: 16 });
  await evaluate("document.getElementById('open-night-time').click(); document.getElementById('calendar-next').click()");
  await setRadiant(129, 48, { speed: 11 });
  await waitFor("!document.getElementById('night-time').open");
  await delay(150);
  assert.equal(await evaluate("document.getElementById('event-note').textContent"), '');
  console.log('Custom radiant framing, terrain, horizon and cancel passed · ' + language);
}

export async function checkCustomShower({ send, evaluate, openView, openWithLanguage, waitFor, appReady }, language) {
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const close = () => evaluate("document.querySelector('dialog[open]').close()");
  const value = id => evaluate(`document.getElementById('${id}').value`);
  const edit = (id, input, type = 'input') => evaluate(`(() => {
    const field = document.getElementById('${id}');
    field.value = '${input}';
    field.dispatchEvent(new Event('${type}', { bubbles: true }));
    if (field.type === 'number') field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const hash = () => evaluate('location.hash');
  const parameters = async () => new URLSearchParams((await hash()).slice(1));
  const tap = async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, button: 'left', x, y, clickCount: 1 });
    }
  };
  const rotate = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, mobile: true, deviceScaleFactor: 2 });
    await waitFor(`innerWidth === ${width} && innerHeight === ${height} && !document.querySelector('[data-rotation-occluded]')`);
    await delay(85);
  };
  const fits = async () => {
    const overflow = await evaluate(`(() => {
      const panel = document.querySelector('dialog[open]');
      const { top, left, right, bottom } = panel.getBoundingClientRect();
      const scroll = panel.querySelector('.dialog-scroll, .map-body');
      return [Math.max(0, -top, -left, right - innerWidth, bottom - innerHeight),
        panel.scrollWidth - panel.clientWidth, scroll.scrollHeight - scroll.clientHeight,
        scroll.scrollWidth - scroll.clientWidth];
    })()`);
    assert(overflow.every(n => n <= 1), 'Panel overflow ' + JSON.stringify(overflow));
  };
  await openView(300, 550, language, 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  const pencilVisible = "document.getElementById('edit-radiant').checkVisibility({ visibilityProperty: true })";
  const markerVisible = "document.getElementById('radiant-marker').checkVisibility({ visibilityProperty: true })";
  const markerAt = (x, y) => waitFor(`${markerVisible} && (() => {
    const rect = document.getElementById('radiant-marker').getBoundingClientRect();
    return Math.hypot(rect.x - ${x}, rect.y - ${y}) < 1;
  })()`);
  assert(!await evaluate(pencilVisible), 'Preset radiants cannot be edited');
  const before = await hash();
  await click('#open-showers');
  const createLabel = await evaluate("document.getElementById('new-custom').innerText");
  await click('#new-custom');
  await delay(100);
  assert(!await evaluate(markerVisible), 'A new shower starts with a blank sky');
  await tap(142, 469);
  assert(await evaluate("document.getElementById('set-radiant').disabled"), 'Ground rejected');
  await tap(151, 258);
  await click('#cancel-radiant');
  assert.equal(await hash(), before);
  await click('#open-showers');
  await click('#new-custom');
  const gesture = async (points, y = 200) => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    for (const [i, xs] of points.entries()) {
      await send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart', touchPoints: xs.map((x, id) => ({ x, y, id })),
      });
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  };
  await gesture([[150], [195], [150]]);
  await gesture([[130, 170], [90, 210]]);
  assert(await evaluate("document.getElementById('set-radiant').disabled"), 'Returning drags and pinches are not taps');
  await click('#cancel-radiant');
  await click('#open-showers');
  await click('#new-custom');
  await delay(160);
  await tap(151, 258);
  await waitFor("!document.getElementById('set-radiant').disabled");
  await click('#set-radiant');
  await waitFor("location.hash.startsWith('#shower=custom&')");
  await delay(100);
  const first = await parameters();
  assert.deepEqual(['zhr', 'r', 'speed'].map(k => first.get(k)), ['3000', '2.2', '40']);
  await markerAt(151, 258);
  await tap(151, 258);
  await waitFor("!document.getElementById('radiant-picker').hidden");
  await tap(142, 469);
  await markerAt(151, 258);
  assert(await evaluate("document.getElementById('set-radiant').disabled"), 'The original marker is only a reference');
  await tap(113, 225);
  await markerAt(113, 225);
  assert(await evaluate("!document.getElementById('set-radiant').disabled"));
  await tap(142, 469);
  await markerAt(113, 225);
  assert(await evaluate("!document.getElementById('set-radiant').disabled"), 'A miss must preserve the last valid choice');
  await click('#cancel-radiant');
  await waitFor(pencilVisible);
  await markerAt(151, 258);
  await click('#open-shower-editor');
  await click('#change-radiant');
  await rotate(600, 300);
  await waitFor(markerVisible);
  assert(await evaluate("document.getElementById('set-radiant').disabled"));
  await rotate(300, 550);
  await markerAt(151, 258);
  await click('#cancel-radiant');
  await click('#shower-editor .edit-cancel');
  await waitFor(pencilVisible);
  const [x, y, target, name] = await evaluate(`(() => {
    const edit = document.getElementById('edit-radiant');
    const rect = edit.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return [x, y, document.elementFromPoint(x, y).id, edit.getAttribute('aria-label')];
  })()`);
  assert.equal(target, 'stel-canvas', 'The pencil must let the canvas handle gestures');
  assert.equal(name, language === 'en' ? 'Change radiant' : '更改辐射点');
  await gesture([[x - 30, x]], y);
  assert(await evaluate("document.getElementById('radiant-picker').hidden"), 'Two fingers never edit');
  await gesture([[x], [x + 2]], y + 18);
  await waitFor("!document.getElementById('radiant-picker').hidden");
  await tap(151, 258);
  await waitFor("!document.getElementById('set-radiant').disabled");
  assert(!await evaluate(pencilVisible), 'No edit affordance during placement');
  await click('#cancel-radiant');
  await waitFor(pencilVisible);
  assert.deepEqual(await parameters(), first, 'Cancel preserves the custom view');
  await gesture([[x], [x - 8]], y);
  assert(await evaluate("document.getElementById('radiant-picker').hidden"), 'A short pan never edits');
  await click('#open-shower-editor');
  await fits();
  const editorCoordinates = () => evaluate(`(() => {
    const row = document.querySelector('#shower-editor-form .dialog-scroll > #change-radiant:first-child');
    const position = row.querySelector('#editor-radiant-position');
    const rect = row.getBoundingClientRect();
    const first = row.querySelector('span').getBoundingClientRect();
    const last = row.querySelector('svg').getBoundingClientRect();
    const coordinates = position.getBoundingClientRect();
    const vertical = Math.min(first.top, coordinates.top) - rect.top;
    if (first.left - rect.left < 4 || rect.right - last.right < 4 || vertical < 4 ||
        Math.max(first.bottom, coordinates.bottom) > rect.bottom - 4 ||
        rect.height < 36 || row.scrollWidth > row.clientWidth + 1 ||
        !row.getAttribute('aria-label').includes(position.textContent)) return null;
    return position.textContent;
  })()`);
  const fixed = await editorCoordinates();
  await rotate(1440, 900);
  await fits();
  await rotate(300, 550);
  await evaluate("document.documentElement.style.fontSize = '20px'");
  assert.equal(await editorCoordinates(), fixed, 'Enlarged radiant row needs padding on all sides');
  await evaluate("document.documentElement.style.fontSize = ''");
  assert.match(fixed, language === 'en' ? /^RA .+° · Dec .+°$/ : /^赤经 .+° · 赤纬 .+°$/);
  await edit('entry-speed', 85);
  await click('#change-radiant');
  assert(await evaluate("document.getElementById('shower-editor').open && document.getElementById('radiant-picker').hidden"),
    'Changing the radiant requires valid parameters');
  await edit('entry-speed', 25.35);
  assert(await evaluate("document.getElementById('editor-reset').hidden && document.getElementById('reset-preset').hidden"),
    'Custom showers have no catalog preset to restore');
  await evaluate("document.getElementById('entry-speed').focus()");
  await rotate(600, 300);
  await fits();
  assert.equal(await editorCoordinates(), fixed);
  assert(await evaluate("document.getElementById('entry-speed').disabled"));
  assert.equal(await value('entry-speed'), '25.35');
  await edit('population-slider', 1.8, 'change');
  await rotate(300, 550);
  assert.equal(await value('population'), '1.8');
  assert.equal(await value('entry-speed'), '25.35');
  await click('#shower-editor .edit-cancel');
  await click('#open-shower-editor');
  assert.equal(await value('entry-speed'), '40');
  await edit('zhr', 4321);
  await edit('population', 2.75);
  await edit('entry-speed-slider', 72, 'change');
  const ceiling = await evaluate("document.getElementById('entry-speed').max");
  assert.equal(await value('entry-speed'), ceiling);
  await click('#shower-editor .edit-done');
  await waitFor("location.hash.includes('zhr=4321')");
  assert.equal((await parameters()).get('speed'), ceiling);
  assert(await evaluate("document.getElementById('active-shower-modified').hidden"));
  await click('#open-night-time');
  await fits();
  assert.equal(await value('night-date'), '2001-11-18');
  await checkNightCalendar(evaluate, language, 'night-date');
  assert(await evaluate("!document.querySelector('.night-curve').checkVisibility()"));
  const position = () => evaluate("document.getElementById('night-radiant-label').title");
  const firstPosition = await position();
  await edit('night-date', '2002-05-18', 'change');
  assert.equal((await parameters()).get('speed'), ceiling, 'The preview does not change the shared speed');
  assert.notEqual(await position(), firstPosition);
  await edit('night-date', '2001-11-18', 'change');
  assert.equal(await position(), firstPosition);
  await click('#night-time .edit-done');
  assert.equal((await parameters()).get('speed'), ceiling, 'Reversing date changes restores the requested speed');
  await click('#open-night-time');
  await edit('night-date', '2024-02-28', 'change');
  await click('#calendar-next');
  assert.equal(await value('night-date'), '2024-02-29');
  await rotate(600, 300);
  await fits();
  await checkNightCalendar(evaluate, language, 'night-date');
  await click('#calendar-next');
  assert.equal(await value('night-date'), '2024-03-01');
  await click('#calendar-previous');
  await edit('night-range', 10);
  const early = await position();
  await edit('night-range', 9999);
  assert.notEqual(await position(), early);
  assert.equal(await value('night-date'), '2024-02-29');
  await click('#night-tonight');
  assert.notEqual(await value('night-date'), '2024-02-29');
  await edit('night-date', '2026-06-21', 'change');
  await click('#night-time .edit-done');
  await click('#open-shower-editor');
  assert.equal(await editorCoordinates(), fixed, 'Changing time preserves the equatorial radiant');
  await close();
  await click('#open-peak-map');
  await waitFor(mapReady);
  assert(await evaluate("!document.getElementById('map-peaks').checkVisibility() && !document.getElementById('night-calendar').checkVisibility()"));
  assert.equal(await evaluate("document.getElementById('map-site-heading').textContent"), '');
  const mapStatus = () => evaluate("document.getElementById('map-status').textContent");
  const beforePin = await parameters();
  const solarClock = await mapStatus();
  assert.match(solarClock, language === 'en' ? /^Local solar time \d\d:\d\d$/ : /^地方平太阳时 \d\d:\d\d$/);
  assert(!await evaluate("document.querySelector('#peak-map .edit-done').disabled"));
  assert(await evaluate(`(() => {
    const search = document.getElementById('map-search');
    search.focus();
    return search.disabled && !search.checkVisibility() && document.activeElement !== search;
  })()`));
  await rotate(300, 550);
  assert.equal(await mapStatus(), solarClock);
  await rotate(600, 300);
  assert.equal(await mapStatus(), solarClock);
  await fits();
  // Move to local noon. Opening and dismissing the night-only calendar
  // must preserve the live UTC, including when its slider stops at sunset.
  const utc = beforePin.get('utc');
  const noon = 1 - (Date.parse(utc) % 86400000) / 86400000;
  await pickMapPoint(evaluate, noon, .5);
  await click('#peak-map .edit-done');
  await click('#open-night-time');
  await fits();
  assert.equal(await evaluate("document.getElementById('night-utc').textContent"), utc.slice(11, 16));
  assert.equal(await evaluate("document.getElementById('night-sky-label').textContent"),
    language === 'en' ? 'Daylight' : '白天');
  assert(await evaluate("document.getElementById('night-nearest').checkVisibility()"));
  // The slider is clamped, but the count or obstruction must describe noon.
  await waitFor("!['', '—'].includes(document.getElementById('night-rate').textContent)");
  const checkDaylightLayout = async () => {
    const layout = await evaluate(`(() => {
      const root = document.documentElement.style;
      const original = root.fontSize;
      try {
        root.fontSize = '20px';
        const chart = document.querySelector('.night-timeline');
        const endpoints = document.querySelector('.night-endpoints');
        const [start, action, end] = [...endpoints.children].filter(el => !el.hidden)
          .map(el => el.getBoundingClientRect());
        return chart.scrollWidth <= chart.clientWidth + 1 && endpoints.scrollWidth <= endpoints.clientWidth + 1 &&
          start.right <= action.left + 1 && action.right <= end.left + 1 &&
          document.getElementById('night-range').getBoundingClientRect().right <= innerWidth;
      } finally {
        root.fontSize = original;
      }
    })()`);
    assert(layout, 'Daylight slider, dates and Go to night must fit at 125%');
  };
  await checkDaylightLayout();
  await click('#night-time .edit-done');
  assert.equal((await parameters()).get('utc'), utc);
  await click('#open-night-time');
  await rotate(300, 550);
  await fits();
  await checkDaylightLayout();
  await click('#night-nearest');
  assert.notEqual(await evaluate('engine.MJD2date(engine.observer.utc).toISOString()'), utc);
  await click('#night-time .edit-cancel');
  assert.equal((await parameters()).get('utc'), utc);
  await rotate(600, 300);
  await click('#open-peak-map');
  await waitFor(mapReady);
  await evaluate(`(() => {
    const map = document.getElementById('world-map');
    const { x, y, width } = map.getBoundingClientRect();
    map.dispatchEvent(new MouseEvent('click', { clientX: x + width / 2, clientY: y + 2 }));
  })()`);
  await rotate(300, 550);
  await fits();
  assert(await evaluate("!document.querySelector('#peak-map .edit-done').disabled && !document.getElementById('map-target-pin').hidden"));
  assert.notEqual(await mapStatus(), solarClock);
  assert.equal(await evaluate("document.getElementById('map-time').dateTime"), beforePin.get('utc'));
  await click('#peak-map .edit-done');
  assert.equal((await parameters()).get('utc'), beforePin.get('utc'));
  await click('#open-night-time');
  assert(await evaluate("!document.getElementById('night-unavailable').hidden && document.getElementById('night-controls').inert"), 'Midnight Sun');
  const calendarTop = () => evaluate("document.getElementById('night-calendar').getBoundingClientRect().top");
  const midnightSunTop = await calendarTop();
  await checkNightCalendar(evaluate, language, 'night-date');
  await edit('night-date', '2026-12-21', 'change');
  assert(await evaluate("!document.getElementById('night-controls').inert"), 'Polar night');
  assert(Math.abs(await calendarTop() - midnightSunTop) < 0.5, 'Date controls moved between midnight Sun and polar night');
  await edit('night-range', 9999);
  await click('#night-time .edit-done');
  await click('#open-night-time');
  assert.equal(await value('night-date'), '2026-12-21');
  await close();
  await click('#open-peak-map');
  await waitFor(mapReady);
  await evaluate("document.getElementById('map-search').focus()");
  const beforeSearch = await parameters();
  await edit('map-search', 'Tokyo');
  await waitFor("document.querySelector('#map-search-results [role=option]')");
  await click('#map-search-results [role=option]');
  await click('#peak-map .edit-done');
  await delay(500);
  const city = await parameters();
  assert(city.has('place'));
  for (const key of ['utc', 'speed', 'radiant-ra', 'radiant-dec']) assert.equal(city.get(key), beforeSearch.get(key));
  assert.equal(city.get('radiant-ra'), first.get('radiant-ra'));
  for (const finish of ['cancel', 'done']) {
    await click('#open-shower-editor');
    assert.equal(await editorCoordinates(), fixed);
    await click('#change-radiant');
    await tap(148, 275);
    await waitFor("!document.getElementById('set-radiant').disabled");
    await click('#set-radiant');
    assert(await evaluate("document.getElementById('shower-editor').open"));
    assert.notEqual(await editorCoordinates(), fixed);
    assert.deepEqual(await parameters(), city);
    await click('#shower-editor .edit-' + finish);
    if (finish === 'cancel') assert.deepEqual(await parameters(), city);
  }
  assert.notEqual((await parameters()).get('radiant-ra'), first.get('radiant-ra'));
  await evaluate(`window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => copied.push(text),
    } });`);
  for (const action of ['view', 'shower']) {
    await click('#open-share');
    await click('[data-share=' + action + ']');
    await waitFor("!document.getElementById('share-menu').open");
  }
  const [exact, auto] = (await evaluate('copied')).map(link => new URL(link));
  assert.equal(exact.search, '');
  assert.equal(auto.search, '');
  assert.equal(exact.hash, await hash());
  const shared = new URLSearchParams(auto.hash.slice(1));
  assert.equal(shared.get('framing'), 'auto');
  assert(!shared.has('fov') && !shared.has('az'));
  assert.equal(shared.get('r'), '2.75');
  await click('#open-showers');
  await click('[data-preset=leonids-2001]');
  assert(!(await parameters()).has('speed'));
  await click('#open-showers');
  assert.equal(await evaluate("document.getElementById('new-custom').innerText"), createLabel);
  assert(await evaluate(`(() => {
    const [resume, create] = [...document.querySelectorAll('.custom-options button')].map(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = range.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return text.left - box.left >= 4 && box.right - text.right >= 4 ? box : null;
    });
    return !!resume && !!create && resume.top === create.top && resume.right < create.left && create.right <= innerWidth;
  })()`), 'Saved and new custom shower actions share one row at minimum width');
  await click('#resume-custom');
  assert.equal(await hash(), exact.hash);
  const recipient = language === 'en' ? 'zh-CN' : 'en';
  await openWithLanguage(exact, recipient);
  await waitFor(appReady);
  await waitFor("document.getElementById('startup-screen').hidden");
  assert.equal(await evaluate('document.documentElement.lang'), recipient);
  assert.equal(await hash(), exact.hash);
  shared.set('zhr', '9876');
  auto.hash = shared;
  await send('Page.navigate', { url: auto.href });
  await waitFor("location.hash.includes('fov=120') && location.hash.includes('zhr=9876')");
  assert.equal(await evaluate('document.documentElement.lang'), recipient);
  await click('#open-showers');
  assert(await evaluate("!document.getElementById('resume-custom').hidden"));
  await click('#resume-custom');
  assert.equal(await hash(), exact.hash, 'Shared showers never overwrite personal drafts');
  // The same midnight can belong to different local evenings on the
  // two sides of the date line. Only the calendar limits further edits.
  for (const [utc, longitude, side, boundary] of [
    ['1600-01-01T12:00:00.000Z', 170, 'previous', '1600-01-01'],
    ['2400-01-01T12:00:00.000Z', -170, 'next', '2399-12-31'],
  ]) {
    const fields = new URLSearchParams(exact.hash.slice(1));
    fields.delete('place');
    fields.set('utc', utc);
    fields.set('lat', 0);
    fields.set('lon', longitude);
    fields.set('speed', 11);
    await openView(300, 550, language, fields.toString().slice('shower='.length));
    await click('#open-peak-map');
    await waitFor(mapReady);
    await pickMapPoint(evaluate, (180 - longitude) / 360, .5);
    await click('#peak-map .edit-done');
    const moved = await parameters();
    assert.equal(moved.get('utc'), utc);
    // Mouse events quantize the pin to a whole CSS pixel.
    assert(Math.abs(+moved.get('lon') + longitude) < 2);
    await openView(600, 300, language, moved.toString().slice('shower='.length));
    assert.equal((await parameters()).get('utc'), utc);
    await click('#open-night-time');
    await fits();
    assert(await evaluate(`document.getElementById('calendar-${side}').disabled`));
    assert.match(await evaluate("document.getElementById('night-unavailable').innerText"), /1600–2399/);
    await click(side === 'previous' ? '#calendar-next' : '#calendar-previous');
    assert.equal(await value('night-date'), boundary);
    assert(await evaluate("!document.getElementById('night-controls').inert"));
    await click('#night-time .edit-cancel');
    assert.equal((await parameters()).get('utc'), utc);
  }
  console.log('Custom radiant, speed, rotation, calendar, date line, poles, city, sharing and resume passed · ' + language);
}
