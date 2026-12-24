# Scattered moonlight

Sunlight and moonlight travel through the [same clear atmosphere](daylight-exposure.md).
The simulation estimates physical sky luminance and colour first. Its observer and
display response then determine how the scene appears on a screen.

## Incident light

[The lunar ephemeris](../engine/src/modules/planets.c) supplies the illuminated
fraction and apparent V magnitude before atmospheric extinction. The magnitude
includes distance, phase, a near-opposition correction and a thin crescent
extension. Both beams use the same zero point of 2.54 μlx at magnitude zero.
The scattering calculation uses the flux ratio 10^(−0.4 (V + 26.74)).
Applying direct beam loss before scattering would count incoming extinction twice.

[ROLO](https://www.usgs.gov/publications/spectral-irradiance-moon) describes
the wavelength and geometry dependence of disk-integrated lunar reflectance.
[The generator](../tools/solar/lunar.py) uses the phase-symmetric terms of
Kieffer & Stone (2005), equation 10. We fitted log spectral shape over 380–779 nm
using Chebyshev orders 1–7 in (wavelength − 580)/200, weighted by visual response.
Each coefficient varies with a cubic in phase and two exponentials with scales
of 5° and 15°. Normalization removes the constant term. Compared with the former
Table 4 interpolation, the relative change in the integrated incident XYZ
components was under 0.1% in the sampled phase range. It omits libration and waxing/waning asymmetry. It multiplies
the extraterrestrial solar spectrum by lunar reflectance and integrates with
the CIE 1931 observer. Dividing by incident Y isolates the spectral shape.
The [USGS observation range](https://astropedia.astrogeology.usgs.gov/download/Moon/Research/ROLO/Documentation/lunar_modeling_and_database.pdf#page=2)
bounds the colour estimate to phase angles 1.55°–97°. Brightness continues
to follow the disk law throughout the lunation, including thinner crescents.

## Propagation and presentation

The method follows the physical separation of source spectrum and atmospheric
transfer in [Jones et al. (2019), section 3.1](https://www.aanda.org/articles/aa/pdf/2019/04/aa33759-18.pdf#page=3).
The offline solver traces 40 bands through the same spherical atmosphere,
including Rayleigh and aerosol scattering, ozone absorption, reflection
and ten scattering orders. It assumes the reference solar disk size for
the partial shadow of either source. It omits variations in that shadow
from lunar phase, angular diameter and lunar eclipses. Near the horizon
the beam and visibility calculations include refraction while the scattering
paths are geometric. The observed direction determines relative azimuth.
Only solar twilight uses the empirical Paranal calibration. The very weak
lunar contribution tapers over the final 3 degrees of the table to zero at −18°.

For each of 21 phases, fit a linear transform from solar XYZ to lunar XYZ for
equal incident lux. Weight the fit by inverse reference luminance. The
[runtime](../engine/src/scattering.c) interpolates this transform once per
observing state. It relights the sampled XYZ, including the Y channel for
luminance-only requests. The transforms and phase axis occupy 840 bytes of
float data. The same transform applies to hemisphere integrals by linearity.

[Sky brightness](../engine/src/skybrightness.c) adds the lunar signal
to the natural background, artificial skyglow and sunlight. The time planner,
stellar and meteor contrast calculations and [sky renderer](sky-reconstruction.md)
read that field. The panorama receives diffuse horizontal illuminance and
the transmitted direct beam separately. The direct disk retains its
calibrated surface colour. The eye's local veiling glare affects visibility
and the displayed flare separately from the atmospheric illumination.

## Optical glare

The [CIE glare equations](https://cie.co.at/publications/cie-collection-glare-2002)
relate light entering the eye and angular separation to an equivalent veiling
luminance. This is separate from [moonlight scattered in the atmosphere](https://arxiv.org/abs/1310.7030).
With the same clear air and Moon, added city light raises the background. The
faint outer glow loses contrast more readily than the bright inner glow.

The [visibility model](../engine/src/visibility.c) uses a softened version
of [Schaefer’s veiling field](https://doi.org/10.1086/132865), V(θ), in cd/m².
The display uses that field to estimate the *increment* in the calibrated
night response F. A point visibility threshold alone cannot predict the
appearance of light well above threshold. See [Ferwerda et al.](https://www.cis.rit.edu/people/faculty/ferwerda/publications/sig96_paper.pdf#page=7)
on the distinction between threshold and suprathreshold contrast.

At the Moon's position, B contains the total directional sky before optical
glare. R uses a fixed dark reference of 0.00025 cd/m² plus the scattered solar
and lunar beams already included in the twilight and source calibration.
Airglow, zodiacal light, [Galactic scatter](galactic-light.md) and artificial light contribute to B on equal terms. The [display calculation](../engine/src/skycolor.c)
evaluates the following ratio with stable logarithmic differences.

    gain(θ) = (F(B + V(θ)) − F(B)) / (F(R + V(θ)) − F(R))

The gain is capped at one. With no direct light the ratio is bypassed.
The visible fraction of the illuminated disk scales the direct glare and
the masking veil. The foreground can hide the disk while the atmosphere
above the observer still scatters its light. This distinction also applies
to the compact-source contribution to the [field meter](observer-pipeline.md).

At each sky update, fit the gain at 0°, 3° and 12° to
`floor + span / (1 + slope × chord²)`, with squared chord length
`2(1 − cos θ)`. Both the [angular glow](../engine/data/shaders/atmosphere.glsl)
and [compact wing](../site/sky/scene-display.js) use the same coefficients.
The compact wing converts pixels to angle using the projection scale at the
Moon. The Sun uses unit gain. Stars and meteors already account for their
local background through their own contrast paths.

This is a display approximation. The anchor angles cover the drawn glow.
They are independent of the Bortle scale. A single background sample can miss
gradients across the glow near the horizon, and a local projection scale is
less accurate far off axis. The apparent radius on a particular display has
no direct calibration to an individual observer's eye.

## Rebuilding

Use the three pinned [solar inputs](daylight-exposure.md), C++17, Python and NumPy.
The optional binary output stores one native double per band and ray,
in band-major order. Generate and consume it on the same host.

```sh
tmp=$(mktemp -d)
c++ -std=c++17 -O3 -pthread tools/solar/transport.cpp -o "$tmp/solve"
python3 tools/solar/spectrum.py "$INPUTS" 10 > "$tmp/bands"
python3 tools/solar/pack.py > "$tmp/rays"
python3 tools/solar/horizon.py >> "$tmp/rays"
"$tmp/solve" 10 5 "$tmp/bands" "$tmp/transfer" < "$tmp/rays" > "$tmp/xyz"
python3 tools/solar/lunar.py "$INPUTS" "$tmp/transfer" > "$tmp/lunar-color.h"
cmp "$tmp/lunar-color.h" engine/src/algos/lunar-color.h
python3 -B tools/check.py
```

## Numerical checks

- Across 130,662 training directions and 39 sampled phase angles, the largest
  relative luminance error from packing and spectral conversion was 0.383%.
  The corresponding maximum on 2,400 extra directions was 0.145%, with
  CIE 1976 Δu′v′ below 0.0021 at the 95th percentile. These tests use the
  reference at the requested direction, isolating the spectral approximation.
- Including interpolation of the geometric grid, 1,956 extra directions with
  both Moon and view above horizontal at four phases gave 0.37% median
  absolute luminance error, 1.22% at the 95th percentile and 6.0% maximum
  against direct spectral integration. These figures measure agreement
  with the solver. The underlying atmosphere is a larger source of uncertainty.
- [Native tests](../tools/check-stellar-contrast.c) cover direct 40-band
  fixtures, flux scaling, the below-horizon transition, continuous dome
  reconstruction at astronomical twilight, and the horizontal illuminance integral.

## Observational cross-check

[Winkler (2022), Tables 4 and A4](https://arxiv.org/pdf/2205.07773#page=17)
provides V-band surface brightness at Sutherland. We used all 97 rows with
reported lunar position and lunar zenith distance at most 85°, taking
1,798 m elevation, class 1 sky, no twilight, published lunar fractions and
angles and approximate distance corrections from the observation dates.
Both models use the same inputs and the app's approximate conversion
V = −2.5 log10(Y / 108000) for Y in cd/m². A photopic measurement and a
Johnson V measurement have different passbands. The sky patches include
site-dependent airglow, unresolved stars and zodiacal light. This historical comparison used the common natural background that preceded
the [directional dust model](zodiacal-light.md).

| Calculation | Median absolute residual, mag/arcsec² | Mean signed residual |
| --- | ---: | ---: |
| H2 empirical | 0.081 | +0.087 |
| J clear atmosphere | 0.266 | +0.347 |
| Offline spectral run at the site's representative aerosol depth | 0.170 | +0.239 |

Positive values mean the simulated sky is darker. The site test used
aerosol optical depth 0.020 near 550 nm instead of 0.00974 at this height,
evaluating the spectral solver directly at each direction. For the eight
measurements within 20° of the Moon the median absolute residuals were
0.583, 1.174 and 0.799 respectively. A second sensitivity run with the
paper's aerosol asymmetry parameter of 0.8 reduced the last figure to
0.614 but increased the all-angle median to 0.216. These are comparisons
at one site. The clear-sky model retains the same aerosol profile as the
daytime sky. No multiplicative lunar correction was fitted to these data.
