// SPDX-License-Identifier: AGPL-3.0-only
import { openChromeTestPage } from './chrome-test-session.mjs';
import { checkPointOptics } from './browser/point-optics.mjs';
import { checkSurfaceExposure } from './browser/surface-exposure.mjs';
import { checkSceneDisplay } from './browser/scene-display.mjs';
import { checkAfterglowObserver } from './browser/afterglow-observer.mjs';
import { measureTrails } from './browser/trail-rendering.mjs';
import { checkTrails } from './browser/trail-assertions.mjs';

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:8765/');
const { send, evaluate, close } = await openChromeTestPage();

try {
  await send('Runtime.enable');
  await send('Page.navigate', { url: new URL('credits.html', site).href });
  for (let i = 0; i < 100; i++) {
    const ready = await send('Runtime.evaluate', { expression: 'document.readyState==="complete" && location.pathname.endsWith("credits.html")', returnByValue: true });
    if (ready.result.value) break;
    if (i === 99) throw Error('Credits page did not load');
    await new Promise(resolve => { setTimeout(resolve, 100); });
  }
  const frame = await evaluate('(' + measureTrails + ')()');
  checkTrails(frame);
  await checkPointOptics(evaluate);
  await checkSceneDisplay(evaluate);
  await checkSurfaceExposure(evaluate);
  await checkAfterglowObserver(evaluate);
  console.log('WebGL 2 scene display, point optics, wakes, long grazers, resident trains and cache passed.', frame);
} finally {
  await close();
}
