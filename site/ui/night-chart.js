// SPDX-License-Identifier: AGPL-3.0-only
import { annualLabel, describeActivity } from './planning-format.js';
import { clamp, mix } from '../math.js';
import { skyCondition } from '../sky/night-light.js';
import { minute } from '../sky/observing.js';

const activityLabels = {
  annual: ['Annual model', '常规活动模型'],
  trend: ['Historical trend', '历史趋势模型'],
  projection: ['Projected trend', '长期趋势推算'],
  possible: ['Possible outburst', '可能爆发'],
  observed: ['Observation-based model', '基于观测的模型'],
  reconstructed: ['Historical reconstruction', '历史重建'],
  forecast: ['Forecast profile', '预测曲线'],
  estimated: ['Estimated forecast profile', '预测曲线估算'],
};

function activityLabel(kind, pattern, local) {
  if (kind === 'outburst') {
    const label = annualLabel(kind, local);
    return pattern ? label + ' · ' + annualLabel(pattern, local) : label;
  }
  return pattern ? annualLabel(pattern, local) : local(...activityLabels[kind]);
}

const skyLabels = {
  day: ['Daylight', '白天'],
  dusk: ['Dusk', '黄昏'],
  dawn: ['Dawn', '黎明'],
  moonlit: ['Moonlit night', '月夜'],
  dark: ['Dark night', '暗夜'],
  skyglow: ['Light pollution', '光污染'],
};

// A fixed scale lets different nights be compared. Compress the roughly
// 300,000:1 sunset-to-dark range while retaining contrast within moonlight.
function skyLevel({ night, solar, moon }, artificial) {
  const ratio = (night + solar + moon + artificial) / night;
  return Math.sqrt(clamp(Math.log(ratio) / Math.log(300000)));
}

const skyColor = level => `color-mix(in srgb, var(--sky-dark), var(--color-blue) ${Math.round(100 * level)}%)`;

function skyBand(levels) {
  const colors = levels.map(skyColor);
  // Long stretches of dark sky only need a stop at each end.
  const stops = [];
  for (let i = 0; i < colors.length; i++) {
    if (colors[i] === colors[i - 1] && colors[i] === colors[i + 1]) continue;
    stops.push(`${colors[i]} ${(100 * i / (colors.length - 1)).toFixed(2)}%`);
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

// Use identical hard edges and coordinates for the overlay and amber bar.
function intervalBand(windows, fraction, inside, outside) {
  const stops = [`${outside} 0%`];
  for (const [start, end] of windows) {
    const left = 100 * fraction(start);
    const right = 100 * fraction(end);
    stops.push(`${outside} ${left}%`, `${inside} ${left}% ${right}%`, `${outside} ${right}%`);
  }
  stops.push(`${outside} 100%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

// Draw both bands and the curve once per night on the same time axis.
export function setupNightChart(byId, local) {
  const graph = byId('night-curve');
  const nightTrack = byId('night-track');
  const skyLegend = byId('night-sky-label');
  const curve = byId('night-curve-line');
  const area = byId('night-curve-area');
  const cursor = byId('night-curve-cursor');
  const dot = byId('night-curve-dot');
  const curveSource = byId('night-curve-source');
  const { width, height } = curve.ownerSVGElement.viewBox.baseVal;
  const padding = 4;
  const bottom = height - padding;

  // The planner bounds the lifetime of the window keys. A different
  // shower or edited peak rate can share its sky but needs its own path.
  const curves = new WeakMap();
  function activityCurve(shower, night, fraction) {
    const profile = shower.activity;
    const { zhr, year } = shower.current;
    const cached = curves.get(night);
    if (cached && cached.id === shower.id && cached.year === year && cached.zhr === zhr) return cached;
    const times = [night.start, night.end, ...profile.peaks, ...profile.samples]
      .filter(time => time >= night.start && time <= night.end);
    for (let time = night.start + minute; time < night.end; time += minute) times.push(time);
    const rates = [...new Set(times)].sort((a, b) => a - b).map(time => [time, shower.rateAt(time)]);
    const curveMax = Math.max(1, zhr, ...rates.map(([, rate]) => rate));
    const curveX = time => width * fraction(time);
    const curveY = zhr => bottom - (bottom - padding) * zhr / curveMax;
    const path = 'M' + rates.map(([time, rate]) => `${curveX(time).toFixed(4)} ${curveY(rate).toFixed(2)}`).join('L');
    const entry = { id: shower.id, year, zhr, path, curveY };
    curves.set(night, entry);
    return entry;
  }

  function drawActivity(shower, night, fraction) {
    const { path, curveY } = activityCurve(shower, night, fraction);
    curve.setAttribute('d', path);
    area.setAttribute('d', `${path}L${width} ${bottom}H0Z`);
    const source = activityLabel(shower.activity.kind, shower.current.annual?.pattern, local);
    curveSource.querySelector('.sr-only').textContent = curveSource.title = describeActivity(source, shower, local);
    curveSource.dataset.infoTopic = shower.current.source + '-activity';
    return (position, zhr) => {
      const x = width * position;
      cursor.setAttribute('x1', x);
      cursor.setAttribute('x2', x);
      dot.style.left = `${100 * x / width}%`;
      dot.style.top = `${100 * curveY(zhr) / height}%`;
    };
  }

  return (shower, { night, bands, artificial }) => {
    const fraction = time => (time - night.start) / (night.end - night.start);
    const { light, radiant, observing } = bands;
    graph.style.backgroundImage = observing.length
      ? intervalBand(observing, fraction, 'var(--observing-window)', 'transparent') : 'none';
    nightTrack.style.setProperty('--night-radiant-band',
      intervalBand(radiant, fraction, 'var(--radiant-above)', 'var(--radiant-below)'));

    function refine() {
      const levels = light.map(sample => skyLevel(sample, artificial));
      nightTrack.style.setProperty('--night-sky-band', skyBand(levels));
    }
    refine();

    function skyLabel(condition, level) {
      skyLegend.style.setProperty('--sky-color', skyColor(level));
      const text = local(...skyLabels[condition]);
      if (skyLegend.textContent !== text) skyLegend.textContent = text;
      return text;
    }

    function showSky(time) {
      const position = fraction(time);
      if (position < 0 || position > 1) return skyLabel('day', 1);
      const index = position * (light.length - 1);
      const left = Math.min(Math.floor(index), light.length - 2);
      const t = index - left;
      // Resolve both neighbors before reading even during a fast drag.
      bands.resolve?.(left, left + 2);
      const a = light[left], b = light[left + 1];
      const level = mix(skyLevel(a, artificial), skyLevel(b, artificial), t);
      return skyLabel(skyCondition(a, b, t, artificial), level);
    }
    // Reproject the cached path and both gradients. Zooming costs no new
    // ephemeris samples, profile evaluations or layout reads.
    function project({ start, end }) {
      const scale = (night.end - night.start) / (end - start);
      const offset = fraction(start) * scale;
      for (const element of [graph, ...nightTrack.children]) {
        element.style.backgroundSize = `${scale * 100}% 100%`;
        element.style.backgroundPositionX = `${scale === 1 ? 0 : 100 * offset / (scale - 1)}%`;
      }
      for (const path of [area, curve]) {
        path.setAttribute('transform', `translate(${-offset * width} 0) scale(${scale} 1)`);
      }
    }
    return { project, refine, showSky,
      mark: shower.hasPeaks ? drawActivity(shower, night, fraction) : null };
  };
}
