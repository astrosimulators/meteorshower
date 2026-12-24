// SPDX-License-Identifier: AGPL-3.0-only
import { createDialogCopy } from './clipboard.js';
import { bindToolbarPopup } from './dialogs.js';

export function setupShareControls({ byId, local, shower, linkFor, onCopied }) {
  const trigger = byId('open-share');
  const dialog = byId('share-menu');
  const status = byId('share-status');
  const field = byId('share-url');
  const clipboard = createDialogCopy(dialog, field, dialog.querySelectorAll('[data-share]'));

  bindToolbarPopup(trigger, dialog, () => {
    const [title, description] = dialog.querySelector('[data-share=shower]').children;
    title.textContent = shower.current.custom ? local('Copy link centered on radiant', '复制以辐射点为中心的链接')
      : local('Copy default shower link', '复制流星雨预设链接');
    description.firstElementChild.textContent = shower.current.custom
      ? local('Same place, time and settings, framed around the radiant', '保留地点、时间和参数，自动取景')
      : shower.current.year
        ? local(`Opens the ${shower.current.year} preset view`, `打开 ${shower.current.year} 年的预设视图`)
        : local('Opens the shower’s preset starting view', '打开流星雨的预设起始视图');
    clipboard.reset();
    field.hidden = true;
    status.textContent = '';
  });

  dialog.addEventListener('click', async event => {
    const action = event.target.closest('button[data-share]');
    if (!action) return;
    const copied = await clipboard.write(action, () => {
      status.textContent = '';
      field.hidden = true;
      return linkFor(action.dataset.share);
    });
    if (copied === undefined) return;
    if (copied) {
      dialog.close();
      onCopied();
    } else {
      status.textContent = local('Copy the selected link.', '请复制已选中的链接。');
    }
  });

  return { setEnabled(enabled) { trigger.disabled = !enabled; } };
}
