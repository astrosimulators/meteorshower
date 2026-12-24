// SPDX-License-Identifier: AGPL-3.0-only
import { peakRateLimit } from '../showers/shower-state.js';
import { formatEquatorialRadiant } from './planning-format.js';

// The offset gives zero a real position and makes the first few steps small
// changes in individual meteors. Farther up, equal drags multiply the rate.
const zhrOffset = 20;
const zhrSteps = 200;
const zhrLogSpan = Math.log1p(peakRateLimit / zhrOffset);
const zhrPosition = value => Math.round(zhrSteps * Math.log1p(value / zhrOffset) / zhrLogSpan);
const zhrAtPosition = position => {
  const value = Math.round(zhrOffset * Math.expm1(position * zhrLogSpan / zhrSteps));
  return Number(value.toPrecision(3));
};

// Number fields keep the exact value, even between slider stops.
const sliderScales = {
  zhr: () => ({ min: 0, max: zhrSteps, step: 1, toPosition: zhrPosition, toValue: zhrAtPosition }),
  r: ({ min, max }) => ({ min, max, step: 0.1 }),
  speed: ({ min, max }) => ({
    min, max: Math.ceil(max), step: 1,
    toPosition: value => value >= (Math.floor(max) + max) / 2 ? Math.ceil(max) : Math.round(value),
    toValue: position => Math.min(position, max),
  }),
};
const fieldIds = { zhr: 'zhr', r: 'population', speed: 'entry-speed' };

export function setupShowerEditor({ byId, shower, local, formatParameter, onEdit, onEdited,
  onOpen, bindEditor, onChangeRadiant }) {
  const dialog = byId('shower-editor');
  const trigger = byId('open-shower-editor');
  const speed = byId('editor-shower-speed');
  const modified = byId('editor-shower-modified');
  const form = byId('shower-editor-form');
  const fields = Object.entries(fieldIds).map(([key, id]) => {
    const input = byId(id);
    const slider = byId(`${id}-slider`);
    const readout = byId(`${id}-readout`);
    const caption = byId(`${id}-preset`);
    const hint = input.closest('.shower-field').querySelector('.shower-field-label p');
    const range = document.createElement('p');
    range.id = id + '-range';
    range.className = 'shower-range-error';
    range.inert = true;
    hint.after(range);
    input.setAttribute('aria-errormessage', range.id);
    return { key, input, slider, readout, caption, hint, range };
  });

  for (const tick of byId('zhr-slider-scale').querySelectorAll('[data-zhr]')) {
    tick.style.setProperty('--tick-position', zhrPosition(Number(tick.dataset.zhr)) / zhrSteps);
  }

  function renderField({ key, input, slider, readout, caption }, value) {
    const changed = shower.isModified(key, value);
    const label = formatParameter(key, value);
    input.classList.toggle('shower-metric-edited', changed);
    slider.classList.toggle('shower-metric-edited', changed);
    readout.classList.toggle('shower-metric-edited', changed);
    readout.textContent = label;
    readout.title = label;
    slider.setAttribute('aria-valuetext', label);
    if (caption) {
      const held = !changed && shower.held.includes(key);
      caption.hidden = !!shower.current.custom;
      caption.inert = !changed && !held;
      caption.title = held ? local('This edit carries over to other years. Reset clears it.',
        '切换年份时会保留此修改，可点按“重置”清除。') : '';
      caption.textContent = held ? local('Kept edit', '跨年保留')
        : local('Preset ', '预设 ') + formatParameter(key, shower.reference[key]);
    }
  }

  function positionSlider(field, value) {
    field.slider.value = field.toPosition ? field.toPosition(value) : value;
  }

  const changeRadiant = byId('change-radiant');
  changeRadiant.addEventListener('click', () => {
    if (!form.reportValidity()) return;
    suspend();
    onChangeRadiant();
  });

  function render() {
    byId('zhr-label').textContent = shower.hasPeaks ? local('Peak ZHR', '峰值 ZHR') : 'ZHR';
    for (const field of fields) {
      const { key } = field;
      if (!Object.hasOwn(shower.current.limits, key)) continue;
      renderField(field, shower.current[key]);
    }
    modified.inert = !shower.modified;
  }

  function syncInputs() {
    const { limits } = shower.reference;
    if (limits.speed) byId('speed-hint').textContent = `${limits.speed.min}–${formatParameter('speed', limits.speed.max)}`;
    for (const field of fields) {
      const { key, input, slider } = field;
      const enabled = Object.hasOwn(limits, key);
      input.closest('.shower-field').hidden = !enabled;
      input.required = enabled;
      if (!enabled) {
        input.value = '';
        continue;
      }
      const { min, max, step, toPosition, toValue } = sliderScales[key](limits[key]);
      Object.assign(input, limits[key]);
      const maxLabel = key === 'zhr' ? formatParameter(key, limits[key].max) : input.max;
      field.range.textContent = local('Range ', '范围 ') + input.min + '–' + maxLabel;
      setInvalid(field, false);
      Object.assign(slider, { min, max, step });
      field.toPosition = toPosition;
      field.toValue = toValue;
      const value = shower.current[key];
      input.value = value;
      positionSlider(field, value);
    }
  }

  function setInvalid({ input, hint, range }, invalid) {
    input.setAttribute('aria-invalid', String(invalid));
    range.inert = !invalid;
    hint.inert = invalid;
  }

  function preview(field, value) {
    setInvalid(field, false);
    if (value === shower.current[field.key]) return;
    onEdit(field.key, value);
    renderField(field, value);
    onEdited();
    modified.inert = !shower.modified;
  }

  for (const field of fields) {
    const { input, slider } = field;
    function typeNumber() {
      if (!input.validity.valid) {
        setInvalid(field, true);
        return;
      }
      positionSlider(field, input.valueAsNumber);
      preview(field, input.valueAsNumber);
    }
    function moveSlider() {
      const value = field.toValue ? field.toValue(slider.valueAsNumber) : slider.valueAsNumber;
      input.value = value;
      preview(field, value);
    }
    for (const event of ['input', 'change']) {
      input.addEventListener(event, typeNumber);
      slider.addEventListener(event, moveSlider);
    }
  }

  const suspend = bindEditor(trigger, dialog, {
    beforeOpen() {
      syncInputs();
      render();
    },
    afterOpen: onOpen,
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || !event.target.matches('input[type=number]')) return;
    event.preventDefault();
    event.target.form.requestSubmit();
  });
  dialog.parentElement.addEventListener('dialoglayoutchange', () => {
    if (!dialog.open) return;
    // The numeric fields disappear in short landscape. Discard unfinished
    // text there so a hidden invalid field cannot block or corrupt Done.
    syncInputs();
    render();
  });

  return {
    dialog,
    syncInputs,
    setShower() {
      const custom = !!shower.current.custom;
      modified.hidden = custom;
      speed.hidden = custom;
      speed.textContent = speed.title = custom ? '' : formatParameter('speed', shower.current.speed);
      changeRadiant.hidden = !custom;
      dialog.classList.toggle('custom-editor', custom);
      if (custom) {
        const position = formatEquatorialRadiant(shower.current, local);
        byId('editor-radiant-position').textContent = position;
        changeRadiant.setAttribute('aria-label', local('Change radiant', '更改辐射点') + ' · ' + position);
      }
      render();
    },
    setEnabled(enabled) { trigger.disabled = !enabled; },
  };
}
