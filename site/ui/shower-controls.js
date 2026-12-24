// SPDX-License-Identifier: AGPL-3.0-only
import { isAnnual } from '../showers/annual.js';
import { formatActivityZhr, setRateInView, setZhr } from './planning-format.js';
import { actionHint } from './locale.js';
import { setupShowerList } from './shower-list.js';
import { setupShowerEditor } from './shower-editor.js';
import { bindDialog } from './dialogs.js';

export function setupShowerControls({ byId, shower, groups, local, language,
  custom, onSelect, onEdit, onReset, onEditorOpened, bindEditor }) {
  const showerMenu = byId('shower-menu');
  const showerButton = byId('open-showers');
  const showerOptions = byId('shower-options');
  const showerList = setupShowerList(showerOptions, byId('shower-groups'), groups, local);
  const resetButtons = [byId('reset-preset'), byId('editor-reset')];
  const showerEditorButton = byId('open-shower-editor');
  const activeShower = byId('active-shower');
  const activeShowerForecast = byId('active-shower-forecast');
  const stage = byId('stage');
  const captions = stage.querySelectorAll('[data-shower-name]');
  const startupName = byId('startup-shower');
  const activeRate = byId('active-rate');
  const editorRate = byId('editor-rate');
  let peakDate;
  const activeShowerModified = byId('active-shower-modified');
  const presetOptions = new Map();
  const annualHint = document.createElement('small');
  const populationFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 3 });
  const alternativeForecast = () => local('Alternative forecast', '备选预测');
  const editor = setupShowerEditor({
    byId, shower, local, formatParameter: formatShowerParameter, onEdit, onEdited: updateShowerDetails,
    onOpen: onEditorOpened, bindEditor,
    onChangeRadiant: () => custom.pick(false),
  });

  function formatShowerParameter(key, value) {
    if (key === 'zhr') return formatActivityZhr(value, false, language());
    // Keep the precise value in the number field, simulation and shared URL.
    const rounded = Number(value.toFixed(3));
    const prefix = rounded === value ? '' : '≈';
    if (key === 'r') return prefix + populationFormat.format(rounded);
    return `${prefix}${rounded} ${local('km/s', '千米/秒')}`;
  }

  const showerName = preset => local(preset.label, preset.labelZh);
  const modelName = preset => showerName(preset) + (preset.alternativeForecast ? local(' (alt.)', '（备选）') : '');
  const yearLabel = year => local(String(year), year + '年');
  const forecastLabel = preset => preset.alternativeForecast ? alternativeForecast() : local('Forecast', '预测');

  // The year belongs to the shower identity, independent of parameter edits.
  // Refresh every caption together on selection, preview, rollback or rollover.
  function showName(name, preset, selection, button, label = modelName(preset)) {
    if (!selection || selection.isUpcoming) {
      button?.removeAttribute('aria-description');
      name.textContent = preset.year ? yearLabel(preset.year) + ' ' + label : label;
      return;
    }
    const year = document.createElement('span');
    year.className = 'shower-selected-year';
    year.textContent = yearLabel(preset.year);
    name.replaceChildren(year, ' ' + showerName(preset));
    button?.setAttribute('aria-description', local('Upcoming ', '近期 ') + yearLabel(selection.upcoming));
  }

  function updateActiveName() {
    const { current, annualSelection } = shower;
    // The dock and startup already give forecasts their own subtitle.
    const title = showerName(current);
    showName(activeShower, current, annualSelection, showerButton, title);
    for (const caption of captions) {
      showName(caption, current, annualSelection);
      caption.title = caption.textContent;
    }
    const suffix = current.forecast ? ' · ' + forecastLabel(current) : '';
    showerButton.title = activeShower.textContent + suffix;
    showName(startupName, current, annualSelection, null, title);
    if (suffix) startupName.append(suffix);
    if (annualSelection) {
      const row = presetOptions.get(shower.id);
      showName(row.name, current, annualSelection, row.option);
      annualHint.textContent = actionHint(local, 'this row to change year or time', '此行更改年份或时间');
      row.option.append(annualHint);
    } else {
      annualHint.remove();
    }
  }

  function createOption(id, preset) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'dialog-option shower-option';
    option.dataset.touchRow = '';
    option.dataset.preset = id;
    const identity = document.createElement('span');
    identity.className = 'shower-identity';
    const name = document.createElement('span');
    name.className = 'shower-option-name';
    name.textContent = modelName(preset);
    const modified = document.createElement('span');
    modified.className = 'shower-modified';
    modified.textContent = local('Modified', '已修改');
    identity.append(name, modified);
    const readout = document.createElement('span');
    readout.className = 'shower-metrics';
    const date = document.createElement('span');
    const rate = document.createElement('span');
    readout.append(date, rate);
    option.append(identity, readout);
    presetOptions.set(id, { option, name, date, rate, modified });
    updatePickerOption(id);
    return option;
  }

  function updateShowerSelection() {
    const preset = shower.current;
    updateActiveName();
    editor.setShower();
    const previous = showerOptions.querySelector('[aria-current]');
    if (previous && previous.dataset.preset !== shower.id) {
      previous.removeAttribute('aria-current');
      updatePickerOption(previous.dataset.preset);
    }
    if (!preset.custom) presetOptions.get(shower.id).option.setAttribute('aria-current', 'true');
    updateShowerDetails();
  }

  function updatePickerOption(id) {
    const reference = shower.option(id);
    const preset = id === shower.id ? shower.current : reference;
    const row = presetOptions.get(id);
    const { name, date, rate, modified } = row;
    if (reference.year) {
      // Open the return the visitor saw, even if its observing window
      // ends while the list is open.
      row.year = reference.year;
      if (id !== shower.id) showName(name, reference, null, row.option);
    }
    date.textContent = peakDate.format(reference.annual?.peak ?? reference.epoch);
    const edited = id === shower.id && shower.isModified('zhr');
    const forecast = reference.year && reference.forecast && !edited;
    setZhr(rate, preset.zhr, language(), { edited, prefix: forecast ? local('Forecast ZHR ', '预测 ZHR ') : 'ZHR ' });
    modified.hidden = id !== shower.id || !shower.modified;
  }

  function updateShowerDetails() {
    const { current: preset, modified } = shower;
    stage.toggleAttribute('data-shower-modified', modified);
    activeShowerForecast.hidden = !preset.forecast;
    if (preset.forecast) {
      activeShowerForecast.textContent = preset.alternativeForecast
        ? local(modified ? 'Alt.' : 'Alternative', '备选预测') : forecastLabel(preset);
    }
    if (!preset.custom) updatePickerOption(shower.id);
    activeShowerModified.hidden = !modified;
    const canReset = shower.changed && !preset.custom;
    for (const button of resetButtons) button.hidden = !canReset;
  }

  function updateInputs() {
    editor.syncInputs();
    updateShowerSelection();
  }

  const resume = byId('resume-custom');
  resume.addEventListener('click', () => {
    showerMenu.close();
    custom.resume();
  });
  byId('new-custom').addEventListener('click', () => {
    showerMenu.close();
    custom.pick(true);
  });

  bindDialog(showerButton, showerMenu, {
    beforeOpen() {
      // The upcoming year can change while the simulator stays open.
      if (shower.current.year) updateActiveName();
      for (const id of presetOptions.keys()) if (isAnnual(id)) updatePickerOption(id);
      resume.hidden = !custom.canResume();
    },
    afterOpen() {
      showerList.reveal(presetOptions.get(shower.id)?.option);
    },
  });
  showerOptions.addEventListener('click', event => {
    const option = event.target.closest('button[data-preset]');
    if (!option) return;
    const id = option.dataset.preset;
    showerMenu.close();
    if (shower.id !== id) onSelect(id, presetOptions.get(id).year);
    else if (isAnnual(id)) byId('open-night-time').click();
  });

  for (const button of resetButtons) {
    button.addEventListener('click', () => {
      // Reset hides its own trigger. Keep keyboard focus in the same footer.
      if (document.activeElement === button) {
        const target = editor.dialog.open ? editor.dialog.querySelector('.edit-cancel') : showerEditorButton;
        target.focus({ preventScroll: true });
      }
      onReset();
    });
  }

  return {
    refreshAnnual() {
      if (shower.current.year) updateActiveName();
    },
    get editorOpen() { return editor.dialog.open; },
    updateInputs,
    setEstimatedRate(rate, altitude, zhr) {
      const expanded = editor.dialog.open;
      setRateInView(expanded ? editorRate : activeRate, rate, altitude, zhr, local, language(), expanded);
    },
    renderLanguage() {
      peakDate = new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric', timeZone: 'UTC' });
      presetOptions.clear();
      showerList.render(createOption);
      updateShowerSelection();
    },
    setEnabled(enabled) {
      showerButton.disabled = !enabled;
      for (const button of resetButtons) button.disabled = !enabled;
      editor.setEnabled(enabled);
    },
  };
}
