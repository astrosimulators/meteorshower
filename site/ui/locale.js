// SPDX-License-Identifier: AGPL-3.0-only
export const { chinese, rememberLanguage, updatePageLanguage } = window.meteorStartup;

export const creditsPage = language => language === chinese ? 'credits.zh-CN.html' : 'credits.html';

const touchPointer = window.matchMedia('(pointer: coarse)');

export function actionHint(local, english, translated) {
  return touchPointer.matches
    ? local('Tap ' + english, '点按' + translated)
    : local('Click ' + english, '点击' + translated);
}
