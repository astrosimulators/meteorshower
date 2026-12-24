# Zodiacal light, the ecliptic band and gegenschein

The three features are views of one interplanetary dust cloud. A local
direction and the observing state determine the light above the atmosphere.
The same field supplies the visible sky, object contrast and illumination
of the ground. Panning and zooming do not change it.

## Extraterrestrial source

[The generator](../tools/solar/zodiacal.py) uses the 500 nm brightness in
[Leinert et al. (1998), Tables 16–17 and equation 22](https://aas.aanda.org/articles/aas/pdf/1998/01/ds1449.pdf#page=36).
At 1 AU we fit log brightness relative to 60 solar S10 units using a bivariate
Chebyshev expansion of degrees 10 and 5. Its coordinates are log elongation
from 15° to 180° and absolute latitude smoothed at 3° divided by elongation.
Multiplication by cos(latitude)^0.85 before exponentiation imposes the polar
limit. The fit gives extra weight to the ecliptic anchors at 30°, 45° and 90°.
On a 1° reference grid outside the inner cone the median difference from the
former optical interpolation was 0.51% and the 95th percentile was 1.55%.
The two
reddened solar spectra span the measured colour as a function of elongation.
The CIE Y integrals at the two endpoints are 0.857 and 0.865 µcd/m² per S10.
Directions inside 15° use a bounded inward power law down to 3°.
This extension mainly enters atmospheric scattering under strong daylight.
It cannot predict the solar corona.

For seasonality and opposition, integrate the cross section per unit volume
times incident sunlight and scattering phase function along rays out to
5.2 AU. Use the displaced smooth cloud and three inclined dust bands from
[Kelsall et al. (1998), Table 1](https://arxiv.org/pdf/astro-ph/9806250#page=3).
Use their geometry with the [optical Hong phase law](https://iopscience.iop.org/article/10.3847/PSJ/acb52e/pdf#page=6).
In the integral each grain has phase angle α in radians. Multiply the phase
law by 1 + 0.15 exp(−α / 0.021), following
[Ishiguro et al. (2013)](https://arxiv.org/pdf/1302.3316#page=11).
This produces the opposition enhancement within the dust field.

The fit already contains a broad antisolar maximum. Use the optical
profile through 120° elongation. From 120° to 165° interpolate smoothly
to the resolved model, retaining the tabulated 180 S10 central level
and normalizing the differential profile to the 157 S10 peak of
[Buffington et al. (2009)](https://ips.ucsd.edu/ftp/pub/bvj_2011/08_2009_icarus_203_124.pdf#page=7).
The angular blend and the separation of absolute and differential
calibration are engineering choices. The resulting annual mean drops
43.5 S10 at a control offset of 12.5° in longitude and 6° in latitude.
The observations give 47 ± 2, with an earlier estimate of 40 ± 5.
These are constraints on a model with residual uncertainty.

Store the log mean and first annual harmonic of the fractional variation
on a periodic Sun-relative longitude and signed latitude grid. Generate
the orbit at fixed radius. At runtime multiply once by R⁻²·³ for Earth's
distance in AU, consistent with the radial slope in
[Hayabusa2 photometry](https://arxiv.org/abs/2303.07013). The geometric
Sun and the J2000 ecliptic set the orientation before refraction.
Omitted effects include higher seasonal harmonics, individual comet trails,
dust transients and an explicit circumsolar resonant ring.

## Atmospheric propagation

[Direct transmission](../engine/src/celestial.c) uses the inverse refraction
and slant columns of the current site in 40 wavelength bands. For diffuse
light, photons also scatter into the line of sight, as discussed by
[Noll et al. (2012), section 3.3](https://www.aanda.org/articles/aa/pdf/2012/07/aa19040-12.pdf#page=8).
Integrate the raw spherical scattering response from the
[solar and lunar solver](moonlight.md) over incident solid angle. Project
the two spectra onto 16 incident elevation rings and five azimuth orders
including the mean. This makes the circular convolution a small set of
products, with a separate response for grazing and ground-intersecting rays.
Solar twilight corrections and the lunar phase law stay with their sources.

The physical field stores absolute XYZ in 108 azimuths, with 2° upper
elevation spacing and 14 limb rows. A finite grid smooths the narrowest
part of the opposition peak. The [dome](sky-reconstruction.md) uses the
existing scene texture and final dither. In normal playback the dust
field refreshes at most two simulated seconds apart, under 0.009° at
sidereal speed. The planner computes only the zenith and uses the azimuthal
mean of the scattering kernel. It evaluates 12 incident azimuths per ring
versus 48 for the full sky.

## Reference and validation

The old natural reference of 250 µcd/m² included an unknown amount of dust.
Reserve a fixed 50.64 µcd/m² for it, leaving 199.36 µcd/m² of other natural
background at zenith. The normalization represents sea level at 1 AU with
the Sun 25° below horizontal and zenith 65° off the ecliptic, averaged over
orbital longitude. It is a calibration convention. The simulation never
subtracts a changing zenith from the field.

The observer and visibility-weighted rate use the directional sum. The
all-sky meteor population cutoff retains the uniform dark reference and
the previous solar, lunar and artificial terms. Neither local zodiacal
contrast nor camera orientation changes that population. A cosine-weighted
integral supplies the horizontal illuminance for the ground. The same field
includes [differential Galactic scatter](galactic-light.md), while the
direct Milky Way is drawn separately. The planner's moonless
baseline includes both contributions to the field while the light-pollution classification stays
relative to the fixed class 1 reference.

[Native checks](../tools/check-celestial.c) compare the compact field with
a separate full-angular calculation for a vertical ecliptic, Sun −20°,
at 1 AU. These are zodiacal luminances alone in µcd/m².

| Site and ray | Full-angular reference | Compact field |
| --- | ---: | ---: |
| Sea level, 10° | 833 | 834 |
| Sea level, 25° | 464 | 466 |
| 4,500 m, 10° | 1,058 | 1,056 |
| 4,500 m, 25° | 510 | 511 |

Numerical agreement here tests the approximation within the clear-sky
model. It does not measure absolute accuracy for a specific observing site.

## Reproduction

Follow [the spectral solver instructions](moonlight.md#rebuilding) through
generation of the raw transfer file. Use the same input directory, NumPy
and SciPy. The runtime requires only the generated WebAssembly module.

```sh
python3 -B tools/solar/zodiacal.py "$INPUTS" "$tmp/transfer" > "$tmp/zodiacal-data.h"
cmp "$tmp/zodiacal-data.h" engine/src/algos/zodiacal-data.h
python3 -B tools/check.py
```
