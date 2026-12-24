# Clear sky from daylight through twilight

This page documents the solar calculation. [Lunar scattering](moonlight.md) shares the transfer field and aerosol profile. [Fireball light](fireball-light.md) uses the same radiative transfer solver with finite-distance incidence.

The original B2 experiment compared two vertical distributions of the same sea-level aerosol column. B uses a single exponential. B2 fits three components to a transparent atmosphere. The direct Sun, glare, scattered sky and solar illumination of the terrain all use the new distribution. The B2 comparison held the night sky and observer response fixed to isolate solar transport.

## Clear-air constraints

[Aerosol model](../tools/solar/aerosols.h) solves for nonnegative optical depths. The [spectral constants](../tools/solar/optics.py) supply the same sea-level coefficients to both the extinction generator and the spectral solver. Optical depth τ is dimensionless. Extinction in magnitudes is 2.5 τ / ln(10).

- Preserve B's 0.015 mag at 550 nm, or τ ≈ 0.01382. This is exceptionally transparent. [ATom airborne profiles](https://acp.copernicus.org/articles/21/15023/2021/) find 532 nm optical depths around 0.02 over the Southern Ocean. [Baars, section 6.2.2](https://www.tropos.de/fileadmin/user_upload/Institut/Abteilungen/Fernerkundung/Daten_PDF/dissertation_baars.pdf#page=105) reports clean Amazon cases spanning 0.011 to 0.037. These comparisons indicate scale only. Neither region defines a global distribution.
- At 2,373 m, use 0.010 at 500 nm, the clear end of the 0.01–0.02 range for [Izaña and Mauna Loa on calibration days](https://acp.copernicus.org/articles/18/14555/2018/). Retain the common Ångström exponent 1.3 across visible wavelengths. Mauna Loa's long-term mean was 1.25. The approximation misses composition-dependent spectral variation.
- Reserve 0.002 at 532 nm in a stratospheric layer. [EARLINET observations](https://acp.copernicus.org/articles/19/15183/2019/) place the clean background minimum around 0.001–0.002 with more typical quiet conditions around 0.004. A unit-area triangle spanning 12–28 km, peaking at 20 km, approximates the [Junge layer](https://doi.org/10.1002/2015RG000511). Its width and shape are idealizations.
- Fit the remainder with a near-surface exponential (B's 1.5 km scale) and a broader tropospheric component (8 km scale, following [OPAC, Table 5](https://lweb.cfa.harvard.edu/HITRAN/HITRAN2012/Aerosols/papers/hess_opac_1998.pdf#page=13)). Each ends at 12 km and integrates to unity before weighting. The broad background extends to sea level, with a separate surface enhancement. This choice avoids a discontinuity in density at a fixed boundary layer height. OPAC uses discrete layers. The superposition here is an approximation.
- For each exponential, F(h) is the fraction above the observer. Solve L + T = τ₀ − S and L F₁(h) + T F₂(h) = τₕ − S at the station after converting both measurements to 550 nm. The resulting τ contributions are 0.00226 near the surface, 0.00964 distributed through the troposphere, and 0.00192 stratospheric. The relative weights are outputs of this scenario. Separate campaigns do not uniquely determine the vertical profile.
- Adopt representative single scattering albedo and asymmetry pairs (0.94, 0.67) for the troposphere from the retrieved means in [the OPAC clean continental fit, Table 7](https://www.mdpi.com/2072-4292/9/7/675) and (1.0, 0.75) for the stratosphere from [Zender et al., section 2.8](https://doi.org/10.1029/97JD01781). These broadband approximations do not resolve wavelength-dependent phase functions.

| Elevation | B solar aerosol optical depth at 500 nm | B2 |
|---|---:|---:|
| Sea level | 0.01564 | 0.01564 |
| 2,373 m | 0.00321 | 0.01000 |
| 3,397 m | 0.00162 | 0.00849 |
| 4,500 m | 0.00078 | 0.00716 |
| 9,000 m | 0.00004 | 0.00360 |

The B2 prediction at Mauna Loa is slightly below the typical calibration range. Local 550 nm extinction there is about 1.17 Mm⁻¹, comparable in scale to the [morning scattering measurement of 1.85 ± 3.43 Mm⁻¹](https://doi.org/10.4209/aaqr.2019.11.0599). Scattering alone excludes absorption. This is a plausibility check. No site-specific weather or terrain data enter the profile.

## Transport and units

[Transport](../tools/solar/transport.cpp) solves scalar radiative transfer offline in spherical shells on a 6,371 km Earth. At each wavelength, rays intersecting the Earth lose direct sunlight. Five area-weighted strips of the solar disk give a partial shadow. The local solar elevation changes along every ray, even one nearly parallel to the horizon. This is what lets the anti-solar shadow rise independently of the warm solar horizon.

- [Spectrum](../tools/solar/spectrum.py) integrates the extraterrestrial ASTM G173 spectrum against the [CIE 1931 2° observer](https://www.cie.co.at/datatable/cie-1931-colour-matching-functions-2-degree-observer). The forty 10 nm bands cover 380 through 779 nm. The source normalization uses the app's zero-point illuminance and reference solar V magnitude. Photopic luminance and astronomical V are close but distinct passbands.
- Gas and aerosol vertical optical depths use the direct model's sea-level coefficients at 550 nm and its wavelength exponents. The diffuse calculation uses a [US Standard Atmosphere 1976 density profile](https://www.pdas.com/bigtables.html) to track the thin upper layers at twilight. The direct solar beam uses analytic molecular and ozone losses plus a tabulated 550 nm aerosol column along the same spherical rays used by the solver. The direct aerosol table ends at true horizontal. [Refracted path ratios](daylight-surfaces.md#refracted-grazing-paths-f) extend it to the apparent limb using the same aerosol layers. The disk still uses apparent coordinates. The ozone column is 300 DU using [SCIAMACHY absorption](https://www.iup.uni-bremen.de/gruppen/molspec/databases/sciamachydata/index.html) at 223 K and a triangular layer from 10 through 40 km.
- The solver iterates through ten orders with ground reflection at albedo 0.10. Rayleigh and Henyey–Greenstein phase functions describe direct scattering with separate particle optics by layer. For diffuse incidence we retain angular moments through degree two. These suffice for the Rayleigh phase function. For indirect aerosol light the positive quadratic phase approximation has a broader forward lobe.
- [The lookup](../engine/src/scattering.c) applies one direction-independent gain at each solar depression. [Patat et al., Table 1](https://arxiv.org/abs/astro-ph/0604128) fixes the zenith V intensity at 2,635 m for 5°–15° depression. The night background is subtracted once. The gain approaches unity at sunset. From 15° to 18° we hold the last gain and smoothly fade residual sunlight to zero. These joins are modeling choices. The measured fit is a calibration constraint, not independent validation. Site and directional ratios and chromaticities come from the solver.
- [Packing](../tools/solar/pack.py) stores log₂ Y and unit-luminance X/Y and Z/Y at 6 elevations, 51 Sun positions, 17 viewing altitudes and 14 relative azimuths. A final entry per dome stores its cosine-weighted diffuse irradiance. The code interpolates in all four axes. Sites outside 0–9 km use the nearest endpoint. The zenith and irradiance need only the site and Sun axes.
- [Source preparation](../engine/src/sky_sources.c) supplies the same physical inputs to the timeline and the [live sky](../engine/src/sky_frame.c). The sky has units of cd/m². Direct and diffuse horizontal illuminance add in lux. [Exposure](../engine/src/skycolor.c) uses a matte 18% reference and transitions from the original twilight display curve at 0° to daylight metering at +12°. The display uses a separate adaptation and tone curve, so displayed RGB cannot be interpreted as absolute radiometry.

The atmosphere represents one clean-air scenario. It omits polarization, refracted scattering paths, clouds, weather, variable ozone, terrain shadows and local aerosol layers. The angular grid resolves broad gradients. The existing glare and disk rendering handle the solar core. Ground panoramas remain photographs with approximate relighting.

## Reproduce

Use C++17, Python 3 and NumPy. Set INPUTS to a directory containing cie.csv (CIE_xyz_1931_2deg.csv), solar.csv ([pvlib ASTM G173 reference CSV](https://github.com/pvlib/pvlib-python/blob/main/pvlib/data/ASTMG173.csv)) and scia.dat (SCIA_O3_Temp_cross-section_V4.1.DAT). If changing the shared spectral constants, first regenerate the direct extinction coefficients with tools/prepare-extinction.py and the three inputs documented there. The script checks all three hashes before generating bands.

```sh
tmp=$(mktemp -d)
c++ -std=c++17 -O3 -pthread tools/solar/transport.cpp -o "$tmp/solve"
python3 tools/solar/spectrum.py "$INPUTS" 10 > "$tmp/bands"
python3 tools/solar/pack.py > "$tmp/queries"
"$tmp/solve" 10 6 "$tmp/bands" < "$tmp/queries" > "$tmp/xyz"
python3 tools/solar/pack.py "$tmp/xyz" > "$tmp/daylight-data.h"
cmp "$tmp/daylight-data.h" engine/src/algos/daylight-data.h
python3 -B tools/check.py
```

## Scientific and regression checks

[Native checks](../tools/check-stellar-contrast.c) sweep solar and viewing angles, verify continuity, shadow limits, exposure, the calibrated zenith and independent integration. The aerosol checks also verify the altitude and zenith-angle ordering and column bounds. A separate 120-case hemispheric integration check across sea level, 2,635 m, 4,500 m and 8,500 m, including intermediate Sun angles, found a maximum relative mismatch of 0.35% in diffuse horizontal illuminance. Comparing the interpolated beam against independent numerical quadrature at 17,593 site/angle pairs found 0.23% error in aerosol transmission at the 95th percentile and 1.33% worst case.

For 42 equally weighted lines of sight at each solar altitude (view elevations 1°, 2°, 3.5°, 5°, 7.5° and 10°, relative azimuths in 30° steps), mean CIE 1976 u′v′ distance between sea level and 4,500 m decreased from 0.02455 to 0.02156 at Sun +35°. Reductions at Sun +5°, +15° and +60° were 15%, 17% and 10%. These values describe chromaticity before display mapping. They are not percentages of perceived haze.

The independent [Prague model](https://cgg.mff.cuni.cz/publications/skymodel-2021/) check used ground-level data, visibility 131.8 km, albedo 0.10, 11 viewing altitudes and 7 relative azimuths. The comparison uses pre-exposure radiance and CIE weights at the reference's coarser spectral resolution. The grid includes repeated zenith directions and the solar vicinity. It gives each direction equal weight.

| Solar elevation | Samples | Median Δu′v′ B / B2 | 90th percentile B / B2 | Median Y relative to reference B / B2 |
|---|---:|---:|---:|---:|
| 0° through 89° | 847 | 0.00680 / 0.00642 | 0.01377 / 0.01276 | 0.939 / 0.959 |
| Same, view ≤10° | 385 | 0.00567 / 0.00567 | 0.01456 / 0.01526 | 1.036 / 1.087 |
| −1° to −4° | 308 | 0.01323 / 0.01387 | 0.02714 / 0.03365 | 1.455 / 1.455 |
| Same, view ≤10° | 140 | 0.01793 / 0.02425 | 0.03133 / 0.03837 | 1.51 / 1.72 |

The horizon at twilight remains the largest uncertainty. This reference has different aerosol assumptions, stops near −4.2° and supplies no high-altitude validation in this data set. The warmer, brighter solar horizon at some twilight angles is consistent with a larger contribution from single scattering in very clear air. [Saito et al.](https://www.jstage.jst.go.jp/article/sola/9/0/9_2013-004/_article) observed that more tropospheric aerosol could make the twilight horizon darker and bluer. This does not validate the exact colors here. A sensitivity run using 0.004 at 532 nm in the stratosphere and 0.010 at 500 nm above 3.4 km yielded a larger mismatch at twilight (median Δu′v′ 0.01794 overall). The selected scenario keeps both input columns near the clean end of observations.

## Night and performance regression checks

The comparison site contains 28 paired 920 × 1100 frames. Six controls were byte-identical to B with a fixed clock, twinkling disabled and zero meteor arrivals. They cover moonless and moonlit skies at sea level and 4,500 m, Bortle 8, and a view just after twilight at a solar altitude of −18.56°. Live meteor rendering was exercised separately. Native physics, photometry, WebGL and bilingual browser suites passed.

Runs compared B `1b7b9ab6fc7e` with B2 `3b52a793a957` on the same M1 Max. Each scene ran twice per version, alternating ABBA and BAAB order, each with still and panning intervals. The CPU mean weights each run and phase equally. Intervals include browser scheduling. Safari used an iPhone 15 Pro Max simulator running iOS 26.2 on the Mac. Simulator results do not establish frame time or thermal behavior on a physical phone.

| Runtime | Total frames | Mean CPU ms B / B2 | Mean fps B / B2 | Worst phase p95 interval ms B / B2 |
|---|---:|---:|---:|---:|
| Chrome Metal, mobile viewport, 860 × 1488 | 5,404 | 2.230 / 2.160 | 60.0 / 60.0 | 16.8 / 16.8 |
| Chrome Metal, desktop, 3024 × 1898 | 1,082 | 2.500 / 2.516 | 60.0 / 60.0 | 16.8 / 16.8 |
| Safari simulator, 860 × 1550 | 5,761 | 1.097 / 1.102 | 60.0 / 60.0 | 17 / 17 |

The mobile runs cover daylight, twilight, night and the live 90,000 ZHR Leonids. Chrome also tested a running clock with four logical CPUs reported. Safari tested both elevations during the day. No WebGL errors, context losses or Chrome density warnings were recorded. Short-run CPU differences are within normal variation.

The heavy work runs offline. The four neighboring domes also supply the solar column when the sky changes. There is no extra shader, draw call, texture or network request. The engine grows from 1,629,920 to 1,631,495 bytes (944,906 to 947,713 bytes under Python gzip level 9).
