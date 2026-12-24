// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic mesopause in Earth-fixed coordinates. Positions are km, winds
// km/s, diffusivities km²/s. Site angles are radians, UTC is in seconds.
import { mix, smoothstep } from '../math.js';
import { trainEmission as e } from './train-emission.js';

const turn = 2 * Math.PI;
// Ri = N² / shear². Around 40 m/s per km gives Ri ≈ 1/4 for typical
// mesopause stability (Li et al. 2005). Actual stability is unresolved.
const criticalShear = 40;
// Mixing intensity spans nearly two orders of magnitude. Interpolate
// in log diffusivity so marginal layers stay near the quiet regime.
const diffusionRange = Math.log(e.turbulentDiffusion / e.quietDiffusion);

// A short-lived disturbance loses coherence as air mixes. Integrate a
// velocity proportional to (1 + t/T)^-2. The background keeps advecting.
// The shader uses the same analytic integral with no frame-to-frame state.
export const packetTime = 180;

export function trainAtmosphere(radius, { latitude = 0, longitude = 0, utc = 0 } = {}) {
  const cp = Math.cos(latitude), sp = Math.sin(latitude);
  const cl = Math.cos(longitude), sl = Math.sin(longitude);
  const hour = utc / 3600;
  const regionalPhase = 0.41 * hour % turn, tidalPhase = turn * hour / 12 % turn;
  const frontPhase = 1.31 * hour % turn, longPhase = 2.1 * hour % turn;
  const packetPhase = 4.4 * hour % turn;

  // Rotate an Earth-fixed wind into the observer frame and remove the
  // component normal to the local shell at the deposit.
  function tangent(a, b, c, n, east, up) {
    const horizontal = cl * a + sl * b;
    const vn = cp * c - sp * horizontal;
    const ve = cl * b - sl * a;
    const vu = sp * c + cp * horizontal;
    const radial = (vn * n + ve * east + vu * up) / (n * n + east * east + up * up);
    return [(vn - radial * n) / 1000, (ve - radial * east) / 1000, (vu - radial * up) / 1000];
  }

  return function transport(segment, sample) {
    const [n, east, up] = sample.position;
    const u = radius + up;
    const r = cp * u - sp * n;
    const x = cl * r - sl * east;
    const y = sl * r + cl * east;
    const z = sp * u + cp * n;
    const h = sample.depositionAltitude - 90;
    const region = x / 128 + y / 95 - z / 177 + regionalPhase;
    const tide = z / 320 - x / 414 + tidalPhase;
    const front = y / 62 - z / 83 + frontPhase;
    const sinRegion = Math.sin(region), cosRegion = Math.cos(region);
    const activity = 0.5 + 0.5 * Math.sin(front);
    const tideSin = Math.sin(tide), relativeTide = Math.sin(tide - region);

    // A broad, mostly linearly polarized wave carries a long arc. A wind
    // reversal confined to one layer can kink just one end of the column.
    const broadK = turn / (15 + 3 * cosRegion);
    const phase = broadK * h + x / 92 - z / 67 + longPhase;
    const broadSpeed = 36 + 34 * activity;
    const sinPhase = Math.sin(phase), cosPhase = Math.cos(phase);
    const broad = broadSpeed * cosPhase;
    const jetWidth = 1.6 - activity, counterWidth = 1.5 + 0.8 * tideSin;
    const jetSpeed = 15 + 32 * Math.cos(tide + front);
    const counterSpeed = 19 + 26 * relativeTide;
    const reversal = Math.tanh((h - 6 * sinRegion) / jetWidth);
    const counter = Math.tanh((h + 6 * sinRegion) / counterWidth);
    const jet = jetSpeed * reversal, counterjet = counterSpeed * counter;
    const drift = tangent(38 * tideSin + broad,
      36 * Math.cos(tide + region) + 6 * sinPhase + jet,
      34 * cosRegion - 0.55 * jet + counterjet, n, east, u);

    // Confine short waves to packets. Both polarization and wavelength
    // vary across the field. Coherent rotation can occur in active layers.
    const layer = h - 6.5 * Math.cos(front + region);
    const width = 3.8 + 2.2 * activity;
    const envelope = Math.exp(-0.5 * (layer / width) ** 2);
    const strength = smoothstep(-0.85, 0.85, Math.sin(region + front));
    const k = turn / (4.9 + 1.6 * relativeTide);
    const wave = k * layer + y / 41 + z / 49 + packetPhase;
    const amplitude = (15 + 32 * strength) * envelope;
    const polarization = 0.62 * Math.sin(tide + region) * strength;
    const along = amplitude * Math.sin(wave), quadrature = amplitude * Math.cos(wave);
    const across = quadrature * polarization;
    const pulse = tangent(along * cosRegion, along * sinRegion, across, n, east, u);
    segment.wind = [drift[0] + pulse[0], drift[1] + pulse[1], drift[2] + pulse[2]];
    segment.perturbation = pulse;

    if (segment.vapor === 0) {
      segment.diffusion = e.quietDiffusion;
      segment.loss = segment.oxidant = 0.5;
      return;
    }
    // Differentiate the same wind at fixed horizontal wave phases. Only
    // the component tangent to the local shell contributes to vertical
    // shear. Derivatives are m/s per km, evaluated once at deposition.
    const jetGradient = jetSpeed * (1 - reversal * reversal) / jetWidth;
    const counterGradient = counterSpeed * (1 - counter * counter) / counterWidth;
    const taper = -layer / (width * width);
    const gradient = k * quadrature + taper * along;
    const dx = gradient * cosRegion - broadK * broadSpeed * sinPhase;
    const dy = gradient * sinRegion + broadK * 6 * cosPhase + jetGradient;
    const dz = polarization * (taper * quadrature - k * along) - 0.55 * jetGradient + counterGradient;
    const radial = dx * x + dy * y + dz * z;
    const shear2 = dx * dx + dy * dy + dz * dz - radial * radial / (x * x + y * y + z * z);
    const shear = Math.sqrt(Math.max(0, shear2)) / criticalShear;
    // A smooth onset admits intermittent mixing on both sides of the
    // nominal threshold. Disturbed layers can remain mixed after a wave.
    const breaking = smoothstep(0.45, 1.45, shear);
    const patch = smoothstep(-0.4, 1.4, Math.sin(0.83 * h + front) + 0.58 * Math.cos(phase - region));
    const residual = activity * patch;
    const mixing = mix(residual * residual, 1, breaking);
    segment.diffusion = Math.min(e.turbulentDiffusion, e.quietDiffusion * Math.exp(diffusionRange * mixing));

    // The lower end often fades sooner. Use the relative
    // ordering of the 86–97 km Leonid measurements, with small layer
    // displacements shared by nearby deposits. Store two unit intervals.
    const height = h + 1.6 * Math.sin(phase + region);
    segment.loss = 1 - smoothstep(-4, 7, height);
    // Nighttime ozone number density peaks near 90 km. This proxy
    // affects chemical activation and yield, never the formation draw.
    const offset = (h - 1.8 * sinRegion) / 4.5;
    segment.oxidant = Math.exp(-0.5 * offset * offset) * (0.72 + 0.28 * Math.cos(front - 0.75 * h));
  };
}
