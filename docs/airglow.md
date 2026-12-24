# Natural airglow

The default night uses a fixed reference spectrum. It represents an annual night mean at 100 solar flux units with 2.5 mm precipitable water. The source observations are from Cerro Paranal. Site elevation changes the transport through the atmosphere. We do not infer the actual emitting state at another location or date.

## Sources and reduction

[Noll et al. (2025)](https://gmd.copernicus.org/articles/18/4353/2025/) describe the PALACE line, continuum and variability model. The generated profiles adapt the [PALACE v1.0 tables](https://doi.org/10.5281/zenodo.14064023) by Stefan Noll, Carsten Schmidt, Patrick Hannawald, Wolfgang Kausch and Stefan Kimeswenger (2024), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The archive itself is an offline input.

1. [airglow.py](../tools/solar/airglow.py) averages each emission group's solar response over the populated night bins using their darkness weights. It keeps the layer heights and converts line and continuum photon radiance to energy and then CIE 1931 XYZ. The visible spectrum is grouped in 5 nm bands subdivided by absorption. The ozone column is counted once.
2. [airglow.cpp](../tools/solar/airglow.cpp) traces the emitting shells through the [shared spherical atmosphere](../tools/solar/atmosphere.h). Longer paths through the layers brighten the sky at low angles. Extinction and redistribution by scattering compete with this increase. The diffuse calculation uses three angular moments and ten scattering orders, an approximation for horizontally uniform emission. Ground-facing paths omit the final reflected surface already drawn by the panorama pass.
3. The generator stores absolute airglow XYZ and a separate scalar remainder for each direction and elevation. Six profiles cover 0–9 km. Each includes 129 samples in sine of apparent altitude and 13 additional samples across the two horizon branches. The four 16-bit components use steps of 1/64 µcd/m² in Y and the corresponding XYZ units. The profile array occupies 6,816 bytes.

## Calibration

At the reference sea-level zenith, the 250 µcd/m² budget includes about 137.26 from airglow, 62.10 from the unresolved remainder and 50.64 reserved for [zodiacal light](zodiacal-light.md). The renderer evaluates actual zodiacal light separately for the selected direction and time. The remainder is empirical. It includes the mean contribution reserved for [Galactic scattering](galactic-light.md). It preserves the calibrated non-zodiacal luminance profile and uses a fixed chromaticity of (0.365, 0.370). Its angular distribution is uncertain, especially at the horizon. This decomposition preserves an existing calibration and does not independently validate the total brightness.

[night_sky.c](../engine/src/night_sky.c) prepares an observer-owned profile for the renderer or a private one for a planner batch. Sky color, point and diffuse visibility use the same linear samples. The profile also integrates downwelling XYZ with cosine weighting. The existing ground and adaptation calibration receives the **change** in incident light relative to the reference, avoiding a second contribution to the baseline. No spectral calculation runs per pixel.

## Extending the model

[Artificial skyglow](artificial-skyglow.md) uses a separate zenith increment. Pass a nonnegative natural emission scale to `night_sky_prepare`. At 1 the profile is the reference. At 0 the empirical remainder survives. A future driver should supply the same state to the planner and renderer, include it in cache invalidation and keep the remainder fixed. This scale represents common changes in intensity only. To vary individual species or continuum groups, export their separate XYZ profiles from the offline reduction and combine them before integrating the profile. Preserve the original reference subtraction when generating variants. Spatially structured bands would require azimuth-dependent samples.

## Rebuild

Use the [daylight input directory](daylight-exposure.md), the original PALACE v1.0 zip, Python with NumPy, SciPy and Astropy, and C++17. The script checks the archive digest. Run from the project root.

```sh
tmp=$(mktemp -d)
c++ -std=c++17 -O3 tools/solar/airglow.cpp -o "$tmp/airglow"
python3 -B tools/solar/airglow.py "$INPUTS" "$PALACE_ZIP" "$tmp/airglow" > "$tmp/airglow-data.h"
cmp "$tmp/airglow-data.h" engine/src/algos/airglow-data.h
python3 -B tools/check.py
```
