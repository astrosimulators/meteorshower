# Artificial skyglow

The light pollution control sets the **extra luminance overhead**. The Bortle scale describes visual conditions. It cannot specify the lamp mix, the direction of a nearby city or today's atmospheric transparency. The simulator represents a clear sky above a region with lighting distributed equally in all directions. At Bortle 1 the artificial contribution is exactly zero.

## From lamps to sky

[The World Atlas](https://pmc.ncbi.nlm.nih.gov/articles/PMC4928945/) motivates combining light reflected by the ground with light escaping at lower angles. [Bará et al.](https://arxiv.org/abs/2002.01494) measured substantial differences in sky spectra between urban locations. The spatial scale, emission mix and lamp mix below define a representative scenario. They are assumptions, not measurements of the observing site.

1. [The spectral reduction](../tools/solar/skyglow.py) mixes equal upward photopic flux from CIE HP2 and LED-B2. It integrates 380–780 nm every 5 nm with the [CIE 1931 2° observer](https://cie.co.at/datatable/cie-1931-colour-matching-functions-2-degree-observer). Gas, aerosol and ozone columns come from the [common optical depths](../tools/solar/spectrum.py).
2. [The diffuse solver](../tools/solar/diffuse.h) models an emitting and reflecting ground boundary under a spherical atmosphere. It iterates three angular moments ten times, using the same transport operator as [airglow](airglow.md). Ground-terminated rays contribute scattered air light only. Reflected light remains in the diffuse solution.
3. [The regional solver](../tools/solar/skyglow.cpp) integrates single scattering over the visible emitting surface with extinction along both legs of each path. Surface brightness follows a Gaussian in chord distance with a 30 km standard deviation. With μ the emission zenith cosine, relative radiance is 0.9 + 0.1 × 15(1 − μ)⁴. Both components have the same cosine-weighted upward integral before mixing. Rayleigh and both aerosol populations use the shared atmospheric profiles.
4. At each wavelength and direction multiply the diffuse solution by regional divided by uniform single-scattered radiance. This approximates the finite footprint for higher orders. Exact three-dimensional transport, local sources, terrain shadowing and clouds remain outside the model.
5. Normalize the resulting XYZ field by zenith Y at each observer height. This holds the selected local sky quality constant as the elevation changes. It does not predict how the same city's brightness would change on climbing a mountain.

At sea level the modeled excess at 30°, 10° and 0° altitude is about 1.93, 3.86 and 6.88 times the zenith excess. The artificial component has an approximate correlated color temperature of 4,430 K overhead and 3,750 K at the horizontal. The displayed color also depends on natural light and adaptation.

## Runtime contract

[The night profile](../engine/src/night_sky.c) starts from the natural reference on every site or slider change. It adds the artificial XYZ profile in linear units before the observer response, using the existing sine-of-altitude grid. The sky-facing grid has 13 heights, 129 rows and four further samples toward the Earth limb. Nine ground-facing rows use 33 heights to resolve short paths. The direct horizon correction uses the natural background as its reference so that scattered light follows the path to the ground. The water reflection retains the incident sky.

The common sampler supplies sky color and contrast thresholds for stars, extended objects and meteors. The planner keeps its private natural samples and adds the zenith increment once. The meteor population and flash references keep the existing zenith convention. Panning and zooming do not change physical meteor generation.

Terrain and exposure receive the integral of artificial XYZ over the upper hemisphere with weight 2π μ dμ, where μ is the sine of viewing altitude. Y enters the illuminance sum once. The remaining color offset joins the other illuminants before adaptation. Natural airglow variability stays independent of the lamp contribution. A future city map would require an azimuth-dependent field shared by the directional contrast sampler, display and illuminance integral.

## Checks against observations

The sea-level horizontal illuminance divided by artificial zenith luminance is 5.34 sr, compared with π sr for uniform illumination. [Bará et al.](https://arxiv.org/abs/2202.07526) show that this ratio depends strongly on source geography. Their regional artificial-light distribution peaks around 2.25π sr. A single value cannot represent all locations.

The reference study grouped 35 clear or nearly clear records into 22 stops from [Berlin 2017](https://arxiv.org/abs/2202.08258), [Berlin 2020](https://www.mdpi.com/2072-4292/12/20/3412), [Balaguer](https://pmc.ncbi.nlm.nih.gov/articles/PMC5532222/) and [two rural sites](https://pmc.ncbi.nlm.nih.gov/articles/PMC6361923/). Given measured total zenith luminance Z in mcd/m², estimate horizontal illuminance in mlx as 1.10 + ratio × max(0, Z − 0.25). This fixed natural reference isolates the effect of angular distribution. Median absolute percentage error fell from 31% to 15%. The dimmest sites gave little discrimination, and the upper-hemisphere scalar estimate at faint sites worsened slightly. The stops are geographically correlated and this comparison helped select the model.

A separate [snow-free overcast and clear-sky study, Table 1](https://www.mdpi.com/2313-433x/5/8/69) reports 7 mlx for a clear night with Z = 1.3 mcd/m². The same calculation gives 6.7 mlx here and 4.4 mlx for a uniform sky. These are checks on integrated brightness only.

## Reproduce

Use C++17, Python 3 and NumPy. Put cie.csv and scia.dat from the [daylight input directory](daylight-exposure.md) in the directory named by INPUTS. Add CIE 2018 [discharge illuminants](https://doi.org/10.25039/CIE.DS.f6rvvnev) as hp.csv and [LED illuminants](https://doi.org/10.25039/CIE.DS.vgssnyfg) as led.csv. The generator checks file digests. Run from the application root.

```sh
tmp=$(mktemp -d)
c++ -std=c++17 -O3 tools/solar/skyglow.cpp -o "$tmp/skyglow"
python3 -B tools/solar/skyglow.py "$INPUTS" "$tmp/skyglow" > "$tmp/skyglow-data.h"
cmp "$tmp/skyglow-data.h" engine/src/algos/skyglow-data.h
python3 -B tools/check.py
```
