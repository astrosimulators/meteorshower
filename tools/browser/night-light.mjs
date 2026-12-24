// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { bandsReady } from './planning-helpers.mjs';

// Count engine work rather than relying on wall-clock timing in CI. A
// prepared night must survive changes to the cursor, light and language.
export async function checkPreparedNight({ openView, evaluate, waitFor }) {
  await openView(390, 690, 'en', 'leonids-2001');
  await waitFor("document.getElementById('startup-screen').hidden");
  await evaluate("document.getElementById('open-night-time').click()");
  await waitFor(bandsReady);
  await evaluate("document.getElementById('night-time').close()");
  const result = await evaluate(`(() => {
    const get = id => document.getElementById(id);
    const fields = ['_prototype_sun_altitude', '_prototype_radiant_height', '_prototype_night_light', '_prototype_night_refine'];
    const originals = fields.map(key => engine[key]);
    const calls = fields.map(() => 0);
    fields.forEach((key, i) => {
      engine[key] = (...args) => { calls[i]++; return originals[i](...args); };
    });
    const input = (id, value) => {
      get(id).value = value;
      get(id).dispatchEvent(new Event('input', { bubbles: true }));
    };
    const read = () => {
      const { style } = get('night-track');
      return {
        sky: style.getPropertyValue('--night-sky-band'),
        radiant: style.getPropertyValue('--night-radiant-band'),
        windows: getComputedStyle(get('night-curve')).backgroundImage,
        curve: get('night-curve-line').getAttribute('d'),
        position: get('night-range').value, label: get('night-sky-label').textContent,
      };
    };
    try {
      get('open-night-time').click();
      input('night-range', 720);
      const before = read();
      get('night-time').querySelector('.edit-done').click();
      get('open-sky-controls').click();
      input('bortle-range', 9);
      document.querySelector('[data-language="zh-CN"]').click();
      get('sky-controls').close();
      get('open-night-time').click();
      const after = read();
      get('night-time').querySelector('.edit-done').click();
      return { before, after, calls };
    } finally {
      fields.forEach((key, i) => { engine[key] = originals[i]; });
    }
  })()`);
  assert.deepEqual(result.calls, [0, 0, 0, 0], 'Opening a prepared night must not resample the sky');
  assert.equal(result.before.position, result.after.position);
  assert.equal(result.before.radiant, result.after.radiant);
  assert.match(result.before.windows, /linear-gradient/);
  assert.equal(result.before.windows, result.after.windows);
  assert.equal(result.before.curve, result.after.curve);
  assert.notEqual(result.before.sky, result.after.sky);
  assert.equal(result.after.label, '光污染');
}

// Exercise the native zenith sampler with a setting Moon, a bright Moon,
// a moonless night, and an urban sky. Every read uses the live slider.
export async function checkNightLight(session, language) {
  const { send, evaluate, waitFor, openWithLanguage, appReady } = session;
  const text = (en, zh) => language === 'en' ? en : zh;
  const open = async bortle => {
    const url = new URL(session.site);
    url.hash = 'shower=custom&utc=2026-12-16T16%3A00%3A00.000Z&radiant-ra=110&radiant-dec=25'
      + '&az=60&alt=40&fov=94&lat=26.5&lon=128&elevation=0&zhr=4321&r=2.5&speed=23&bortle=' + bortle;
    await openWithLanguage(url, language);
    await waitFor(appReady);
    assert(await evaluate(`(() => {
      const utc = engine.observer.utc;
      document.getElementById('open-night-time').click();
      return engine.observer.utc === utc;
    })()`), 'Drawing the timeline must not seek the sky');
  };
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 2, mobile: true,
  });
  const date = value => evaluate(`(() => {
    const date = document.getElementById('night-date');
    date.value = '${value}';
    date.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const sample = async (position, expected) => {
    await waitFor(bandsReady);
    const result = await evaluate(`(() => {
      const slider = document.getElementById('night-range');
      const track = document.getElementById('night-track');
      const label = document.getElementById('night-sky-label');
      slider.value = Math.round(slider.max * ${position});
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const [radiant, sky] = [...track.children].map(el => getComputedStyle(el));
      const scroll = document.querySelector('#night-time .dialog-scroll');
      return {
        condition: label.textContent, spoken: slider.getAttribute('aria-valuetext'),
        position: document.getElementById('night-radiant-label').title,
        color: getComputedStyle(label, '::before').backgroundColor,
        bands: radiant.backgroundImage.includes(radiant.getPropertyValue('--color-yellow-rgb').trim())
          && sky.backgroundImage.startsWith('linear-gradient') && parseFloat(sky.height) > parseFloat(radiant.height),
        top: track.getBoundingClientRect().top,
        skyLeft: label.getBoundingClientRect().left,
        fits: scroll.scrollHeight <= scroll.clientHeight + 1 && scroll.scrollWidth <= scroll.clientWidth + 1,
      };
    })()`);
    assert.equal(result.condition, expected);
    assert(result.position && result.spoken.includes(result.position));
    assert(result.spoken.includes(expected) && result.bands && result.fits, JSON.stringify(result));
    return result;
  };

  const moonlit = text('Moonlit night', '月夜');
  const dark = text('Dark night', '暗夜');
  await resize(300, 550);
  await open(1);
  const dusk = await sample(0, text('Dusk', '黄昏'));
  const evening = await sample(0.2, moonlit);
  assert.notEqual(evening.position, dusk.position, 'Radiant position follows the time slider');
  // Okinawa, Dec 16. The 43% Moon is now only 6° up. It adds enough
  // light to matter but no longer dominates the natural background.
  const setting = await sample(0.42, moonlit);
  const midnight = await sample(0.5, dark);
  const dawn = await sample(1, text('Dawn', '黎明'));
  const portrait = [dusk, evening, setting, midnight, dawn];
  assert.equal(new Set(portrait.map(s => s.top)).size, 1);
  assert.equal(new Set(portrait.map(s => s.skyLeft)).size, 1);
  assert.notEqual(evening.color, setting.color);
  assert.notEqual(setting.color, midnight.color);
  await resize(600, 300);
  await date('2026-12-23');
  assert.notEqual((await sample(0.5, moonlit)).color, evening.color);
  await date('2026-12-30');
  const beforeRise = await sample(0.2, dark);
  const afterRise = await sample(0.8, moonlit);
  assert.equal(afterRise.skyLeft, beforeRise.skyLeft, 'Scrubbing must keep the sky legend anchored');
  await date('2027-01-06');
  assert.equal((await sample(0.5, dark)).color, midnight.color);
  await date('2026-12-14');
  // On Dec 14 the zodiacal background raises the moonless zenith
  // from the old 250 to ~288 µcd/m². The crescent crosses 0.20 mag
  // near 10:25 UTC. Bracket it while the Moon is still well up.
  await sample(0.11, moonlit);
  await sample(0.16, dark);
  await sample(0.3, dark); // The crescent is still up, but only about 4° high.

  const polluted = text('Light pollution', '光污染');
  // At the same lunar phase, increasing artificial light can take the
  // zenith increment below 0.20 mag even while the Moon is high.
  await open(4);
  await sample(0.16, moonlit);
  await sample(0.42, polluted);
  await open(5);
  await sample(0.16, polluted);
  await sample(0.42, polluted);
  await open(9);
  await sample(0.16, polluted);
  await date('2026-12-23');
  await sample(0.5, moonlit); // Even a city sky is affected by a high full Moon.
}
