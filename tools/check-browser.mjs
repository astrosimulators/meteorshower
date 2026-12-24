// SPDX-License-Identifier: AGPL-3.0-only
import { openViewerSession, instrumentViewer } from './browser/session.mjs';
import {
  checkButtonFeedback, checkContextualInfo, checkEditorReset, checkShowerSliders, checkToolbar, checkVisitorControls,
} from './browser/controls.mjs';
import {
  checkKeyboardFocus, checkKeyboardLayouts, checkShortLandscapeRotation,
} from './browser/keyboard.mjs';
import {
  checkAnnualViewRestore, checkHashNavigation, checkRecovery, checkReloadSnapshot, checkStartup,
} from './browser/lifecycle.mjs';
import { checkLiveCaptions, checkPickerJourney } from './browser/picker-journey.mjs';
import { checkJumpToPeak, checkPeakNavigation } from './browser/planning.mjs';
import { checkAnnualYears } from './browser/annual-years.mjs';
import { checkPlaceSearch } from './browser/peak-map.mjs';
import { checkNightLight, checkPreparedNight } from './browser/night-light.mjs';
import { checkTimelineCache, checkTimelineZoom } from './browser/timeline.mjs';
import { checkAnnualReturns } from './browser/annual-returns.mjs';
import { checkCustomShower, checkRadiantCursor, checkRadiantEditing } from './browser/custom-shower.mjs';
import { checkDaylightRidges, checkHorizonVisibility, checkIllumination, checkLunarHighlights, checkSkyHighlights, checkTwilightGradient } from './browser/illumination.mjs';
import { checkResourceRecovery } from './browser/loading.mjs';
import { checkSuggestedSites, checkLocationPolicy } from './browser/location-policy.mjs';
import { checkMilkyWay } from './browser/milky-way.mjs';
import { checkMeteorVisibility } from './browser/meteor-visibility.mjs';
import { checkPointMagnitudes } from './browser/point-optics.mjs';
import { checkDefaultFraming, checkDiagnostics, checkObserverCache, checkRadiantOverlay, checkSkyOnlyHint } from './browser/sky.mjs';
import { checkActionFeedback, checkDialogRecovery } from './browser/feedback.mjs';
import { checkPanoramaUploads } from './browser/panoramas.mjs';
import { checkTouchNavigation, checkTouchTargets } from './browser/touch.mjs';
import { checkZoom } from './browser/zoom.mjs';
import { checkViewports } from './browser/viewport.mjs';

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:8765/');
const session = await openViewerSession(site);
try {
  await instrumentViewer(session);
  await checkStartup(session);
  await checkSuggestedSites(session);
  await checkMilkyWay(session);
  await checkResourceRecovery(session);
  await checkViewports(session);
  await checkSkyOnlyHint(session);
  await checkDefaultFraming(session, 390, 690, 'en', 'leonids-1966');
  await checkDefaultFraming(session, 600, 300, 'zh-CN', 'leonids-1966');
  await checkDefaultFraming(session, 844, 390, 'en', 'leonids-2001');
  await checkDefaultFraming(session, 300, 550, 'zh-CN', 'leonids-1866');
  await checkDefaultFraming(session, 600, 300, 'en', 'andromedids-1872');
  await checkDefaultFraming(session, 1024, 768, 'en', 'perseids');
  await checkZoom(session, 390, 690, true, 'en');
  await checkZoom(session, 600, 300, true, 'zh-CN');
  await checkZoom(session, 800, 1200, false, 'zh-CN');
  await checkZoom(session, 1280, 800, false, 'en');
  await checkObserverCache(session);
  await checkPanoramaUploads(session);
  await checkPreparedNight(session);
  await checkTimelineCache(session);
  await checkRadiantOverlay(session);
  for (const language of ['en', 'zh-CN']) {
    for (const [width, height] of [[300, 550], [600, 300]]) {
      await checkLocationPolicy(session, width, height, language);
      await checkActionFeedback(session, width, height, language);
      await checkDialogRecovery(session, width, height, language);
      await checkEditorReset(session, width, height, language);
      await checkPickerJourney(session, width, height, language);
    }
    await checkNightLight(session, language);
    await checkAnnualYears(session, language);
    await checkAnnualReturns(session, language);
    await checkPeakNavigation(session, language);
    await checkVisitorControls(session, language);
    await checkJumpToPeak(session, 300, 550, language);
    await checkJumpToPeak(session, 600, 300, language);
    await checkJumpToPeak(session, 320, 480, language);
  }
  await checkJumpToPeak(session, 1024, 768, 'en');
  await checkShortLandscapeRotation(session, 'en');
  await checkShortLandscapeRotation(session, 'zh-CN');
  await checkKeyboardLayouts(session, 932, 500, 'en');
  await checkKeyboardLayouts(session, 300, 550, 'en');
  await checkKeyboardLayouts(session, 300, 550, 'zh-CN');
  await checkContextualInfo(session);
  await checkButtonFeedback(session);
  await checkTouchTargets(session, 932, 360);
  await checkTouchTargets(session, 390, 690);
  for (const language of ['en', 'zh-CN']) {
    await checkTouchTargets(session, 300, 550, language);
    await checkTouchTargets(session, 600, 300, language);
  }
  await session.openView(390, 690, 'en');
  await checkTouchNavigation(session);
  await checkToolbar(session);
  await session.openView(390, 690, 'en');
  await checkKeyboardFocus(session);
  await checkShowerSliders(session);
  await checkLiveCaptions(session);
  await checkPlaceSearch(session);
  // Recover the selected city from the same URL, then switch to an annual shower.
  await checkRecovery(session);
  await checkAnnualViewRestore(session);
  await checkReloadSnapshot(session);
  await checkHashNavigation(session);
  await checkIllumination(session);
  await checkLunarHighlights(session);
  await checkDaylightRidges(session);
  await checkTwilightGradient(session);
  await checkSkyHighlights(session);
  await checkHorizonVisibility(session);
  await checkPointMagnitudes(session);
  await checkMeteorVisibility(session);
  // Like timeline zoom, each custom shower test needs a fresh touch
  // surface. Reusing Chrome's emulated device can drop the second locale's
  // pointer sequence after the placement and rotation gestures.
  for (const language of ['en', 'zh-CN']) {
    const custom = await openViewerSession(site);
    try {
      await instrumentViewer(custom);
      await checkCustomShower(custom, language);
      custom.verifyResponses();
    } finally {
      await custom.close();
    }
  }
  await checkRadiantCursor(session, 1280, 800, 'en');
  await checkRadiantCursor(session, 1600, 720, 'zh-CN');
  await checkRadiantEditing(session, 300, 550, 'en');
  await checkRadiantEditing(session, 600, 300, 'zh-CN');
  await checkDiagnostics(session);
  session.verifyResponses();
  for (const language of ['en', 'zh-CN']) {
    for (const [w, h] of [[300, 550], [600, 300], [320, 480], [568, 320]]) await checkTimelineZoom(session, w, h, language);
  }
  console.log('Milky Way layers, terrain and flash lighting, meteor visibility, point magnitudes, 120° framing, loading screen and retry, shower sliders, sky badges, toolbar settings, share links, credits, touch navigation, city selection, focus, and recovery passed.');
} finally {
  await session.close();
}
