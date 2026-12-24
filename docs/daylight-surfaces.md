# Daylight surfaces and horizon · experiments C2 through G

[Version B2](daylight-exposure.md) supplies the atmosphere, direct solar
transmission and adaptation. C2 keeps that field and changes how it interacts
with two kinds of surface. Photographs represent nearby opaque surfaces.
Light from the Moon travels through the full atmospheric column.

## Lighting and exposure

[Atmosphere preparation](../engine/src/sky_frame.c) caches the
surface field per observer revision. Direct and diffuse horizontal RGB
illuminance divided by π give the incident terms for a Lambertian surface.
The direct term varies with the cosine of the incidence angle on an
estimated slope. Near sunrise the beam adjustment is limited to avoid
amplifying small errors in the estimated slope. This accounts for orientation approximately. A single
panorama cannot recover surface normals or move the shadows in the photo.

The linear RGB inputs have photopic Y in cd/m². The
[shared exposure function](../engine/data/shaders/surface_exposure.glsl)
matches the night logarithm and daylight shoulder in
[skycolor.c](../engine/src/skycolor.c). On the ground the existing exposed
twilight image blends into the metered daylight image as the Sun rises from
0° to 12°. Each endpoint is exposed once. The final adaptation and display
conversion still run once for the entire scene. At night no surface map is
needed and the original terrain shader runs.

## Atmospheric paths and water

The original HiPS photography is unchanged. The [material preprocessor](../tools/prepare-surfaces.py)
uses the installed level-zero tiles and their coverage masks to build one
lossless 512² texture per panorama. Each face uses a 128² block. R and G
encode the square roots of reflectance gain divided by 4 and estimated
range in km divided by 32. B encodes potential water and A encodes
distant land confidence. These are data channels, including alpha. Keep
straight RGBA through lossless encoding and decoding. Shared edge texels
are reconciled before encoding.

The photograph already contains scattered light. Treating the pale cyan
of a distant hillside as diffuse reflectance counts that light twice.
The shader combines the coarse classification with the source colour and
elevation angle, separating distant land from reflective water. It pulls
the land estimate toward neutral diffuse reflectance while retaining local
detail. The mapping centres on 0.075 for input reflectance 0.30 with a
half slope in log space. These are priors for this set of panoramas. They
cannot recover exact albedo or erase stitching errors in the source.

The medians for land reflectance, range of the backdrop, coastal viewpoint
height and broad shading correction are scene estimates. They do not come
from surveyed geometry. Observer elevation controls the air, independently
of the altitude of the photographic site. Coastal sea range uses a spherical
Earth with horizon dip. The distant mountain estimate uses height in the
image and colour. Tree lines, snow, boats and bright surf are ambiguous.

The [terrain shader](../engine/data/shaders/terrain.glsl) uses
`L = T L_surface + (1 − T) L_sky`, with `T = exp(−k d)` in each channel.
Local molecular and aerosol densities come from B2's vertical profiles.
The calculation approximates a uniform local path with a sky source term.
A [finite-distance scattering solution](https://cgg.mff.cuni.cz/publications/skymodel-2021/)
would also resolve changing densities and source functions along the ray.

For reflected skylight a second output of the angular sky calculation stores
incident linear RGB before exposure. The terrain shader samples this field
in the reflected direction and approaches the hemispheric diffuse level
while daylight and twilight are mixed.
Water uses an air–water Fresnel approximation and the isotropic slope
variance from [Cox and Munk](https://opg.optica.org/josa/abstract.cfm?uri=josa-44-11-838)
at an assumed wind of 3 m/s. The photograph estimates local texture,
shelter and water-leaving colour. Wave directions, shore occlusion and
underwater topography are unknown.

## Moon

The [planet shader](../engine/data/shaders/planet.glsl) uses existing lunar
photometry, illumination, atmospheric transmission and relief. The apparent
lit and Earth-lit areas supply separate inputs to the existing
[Crumey extended-target threshold](https://arxiv.org/abs/1405.4209).
This uniform-target approximation uses angular area in the sky and does
not change the physical brightness with zoom. The smooth detection band
and the blend between photopic and night viewing are display choices.
[Earthshine measurements](https://bbso.njit.edu/Research/EarthShine/literature/Montanes_etal_2007_AJ.pdf)
constrain the order of magnitude. Cloud cover on Earth changes the actual
signal.

Let B be the sky radiance at the lunar centre, S the transmitted detectable
lunar signal and F the shared response. The Moon contributes
`F(B + S) − F(B)`. The sky pass contributes the local background once.
The approximation assumes little variation of the broad sky across the
disk. The existing night optics take over as the solar contribution falls
through 5 to 0.005 cd/m².

At wide fields of view the illuminated width may be much smaller than a
pixel while the arc still spans several pixels. In the local image plane
the projected direction to the Sun sets the sampling axes. The shader
integrates six strips across an approximate pixel footprint, clipping
each strip to the limb and terminator. It accumulates illuminated and
total area and samples the incidence response on each lit strip. This
filters the light before nonlinear exposure. The lunar mesh still carries
the detailed texture at high magnification. A separate narrow glare peak
would count this light twice, so the compositor uses only the broad wing
for the Moon at night. Neither flux at the ground nor the sky brightness
model depends on zoom.

## Regeneration and checks

Use Python 3 with NumPy and SciPy, the WebP command-line tools and C++17.
Regenerate the local coefficients whenever the site grid or density profiles
change. The standard build packages the shaders. No offline solver runs
on the phone.

```sh
tmp=$(mktemp -d)
python3 tools/prepare-surfaces.py
c++ -std=c++17 tools/solar/local-air.cpp -o "$tmp/local-air"
(cd tools/solar && python3 -c 'from pack import SITES;print(*SITES)') | "$tmp/local-air" > engine/src/algos/local-air.h
python3 tools/build-engine.py --work-dir "$tmp/build"
python3 tools/check.py
```

[Native checks](../tools/check-stellar-contrast.c) cover altitude interpolation,
colour ordering, range attenuation, earthshine thresholds and daytime
contrast. For visual regression, compare the same observer, time, projection
and clock with arrivals and scintillation off. Wait for sky readiness.
Check the horizon when panning over water, exposed rock and sheltered coves,
and the sky behind a crescent, half Moon and gibbous Moon. Include at least
one dark and one moonlit night with the same settings.

## Validation against C

The [browser checks](../tools/browser/illumination.mjs) measure the lit
arc, central contrast and peak brightness while zooming out and returning
to the initial view. For both Atlantic Cliffs and High Tatras they also
check that distant ridges remain visible and darker than the adjacent
daytime sky. The underlying photographs and night terrain pass are unchanged.

The three material maps total about 100 kB. Each loaded 512² RGBA8 texture
uses 1 MiB without mipmaps, unchanged from C. The added channel requires
no extra sampler, framebuffer or scene pass.

On 18 December 2026, 61 paired frames in Chrome used the same view links
with arrivals and scintillation disabled. Solar and lunar positions, zenith
brightness and drawing buffer dimensions agreed in every pair. The four
moonless dark controls differed by at most one code value at one pixel.
In the daylight samples at 920 × 1100, the Atlantic Cliffs ridge averaged
RGB (109, 120, 140) against (129, 142, 159) for nearby sky. High Tatras
also showed a darker ridge. These checks catch contrast inversion and do
not establish the real reflectance of the photographed terrain.

A short interleaved comparison ran both builds twice for each of three
views (twilight crescent, Atlantic Cliffs, dark night), still and panning.
Chrome on M1 Max Metal used a fixed 860 × 1488 buffer. C averaged 60.00
fps over 1,441 frames and C2 averaged 59.96 over 1,439. One night-pan
interval in C2 exceeded 20 ms. The highest per-phase mean p95 was 16.8 ms
in both. These are capped desktop measurements without meteor activity.
They do not measure a physical phone's sustained performance.

## D · direct view below horizontal

The C2 atmosphere texture serves two purposes. An observer looks directly
through the atmosphere, while the sea samples the upward sky reflected
across the horizontal. The two directions coincide on the horizontal.
They diverge below it. The supplied landscape masks can expose that
part of the image, particularly looking east in High Tatras.

D retains C2's incident field, terrain and exposure. It computes a separate
solar contribution for the exposed part of the first atmospheric grid
cell below horizontal. The pre-terrain compositor resolves the signed view
using the same inverse stereographic projection as the meteor renderer.
No panorama name or per-panorama colour adjustment enters this calculation.

### Physical field

Use [the existing spherical transport solver](daylight-exposure.md), its
spectral bands, gas and aerosol distributions, diffuse ground reflectance
of 0.10 and ten scattering orders. At radius r = R + h and Earth radius
R = 6,371 km, the tangent length L is √(h(2R + h)). The sine of the
[geometric dip](https://aty.sdsu.edu/explain/atmos_refr/dip.html) is
t = L/r. The minimum reference eye height is 1.65 m. As in C2, scattering
paths are straight. Actual refraction depends on the atmosphere.

For a ray with downward vertical component d between zero and t, the
solver integrates along both sides of the tangent to the top of the
atmosphere. At d > t, the ray ends on the reference sphere. Include
in-scattering along this finite segment plus the transmitted light at
the ground. Its length divided by L is t / (d + √(d² − t²)), the near
root of the quadratic in a form stable at small h. The limiting values
of the two radiance functions at the tangent differ.

The [precomputed atmosphere formulation by Bruneton](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl)
also separates ground intersections from paths clearing the sphere.
[Wilkie and colleagues](https://cgg.mff.cuni.cz/publications/skymodel-2021/)
cover elevated observers and downward views in a different fitted model.
These references motivate the geometry and path separation. Neither
specifies the display filter below.

### Sampling and display

[The offline table](../tools/solar/horizon.py) uses nine observer heights,
the same solar axis as the upper sky, nine relative azimuths and separate
rows in normalized depression (five) and ground range (nine). Both
branches have their own endpoint at the tangent. The runtime samples the
same solar time and twilight calibration as the upper dome. Site interpolation
uses square root of height, which tracks tangent distance near the surface.
The local night, urban and lunar background at zero altitude is retained.

Each atmosphere revision yields a 72 × 14 RGBA16F texture (8,064 bytes).
It contains exposed scene colour and solar fraction. It is reused on
camera motion. A separate incident dome supplies the water reflection. The direct view uses no additional framebuffer or draw pass.

The photograph's skyline is fixed, independent of the simulated site.
Simply painting the solver's flat Earth surface all the way to the photo
edge shows a false second skyline. The [compositor](../site/sky/horizon.js)
uses the original mesh horizon node and the linear basis of the next node
in sine altitude. It filters the limb over the existing 0.01 sine-altitude
smoothing scale and pixel footprint. These choices resolve an inherently
approximate join between the sky model and a photograph. They leave the
photograph, picking geometry, astronomical horizon and all positive view
elevations intact.

Mix the endpoints in linear scene RGB. Apply adaptation and gamut fitting
once in the final display after interpolation. At solar altitude −18° and
below, the grazing field is bypassed entirely. The join remains approximate.
There is no survey of the local terrain or reconstruction of the actual
atmospheric state.

### Reproduction and limits

After creating the bands and solver in [the atmosphere instructions](daylight-exposure.md),
run the following from the app root.

```sh
python3 -B tools/solar/horizon.py > "$tmp/limb-queries"
"$tmp/solve" 10 6 "$tmp/bands" < "$tmp/limb-queries" > "$tmp/limb-xyz"
python3 -B tools/solar/horizon.py "$tmp/limb-xyz" > "$tmp/horizon-data.h"
cmp "$tmp/horizon-data.h" engine/src/algos/horizon-data.h
python3 -B tools/check.py
```

In a separate 9,240-ray interpolation check we compared direct solver XYZ
to the stored grid, with solar calibration divided out on both sides and
linear XYZ interpolation between the two adjacent view rows. This isolates
table error before display and filtering. Median absolute relative Y error
was 1.43%, the 95th percentile 7.02%. The worst case was 33.1% at 8.75 km,
Sun −14.8°, view −2.35°, relative azimuth 55°, for a very dim solar term.
Accuracy relative to the solver does not establish accuracy relative to
an actual observation.

The matched Chrome gallery includes 41 pairs with fixed camera, time,
observer position, disabled scintillation and no meteor arrivals. All 31
daylight and twilight pairs matched above the horizontal. Of ten dark
and moonlit pairs, eight matched exactly and two differed by one code
value at one pixel. The same pre-terrain field was also compared while
switching landscapes in place. A separate 240-frame sweep tested moving
the clock and camera, including entry to night.

## Direct visibility at the Earth limb (E)

Determine occultation once per observer, before choosing a field of view.
The observer stores one tangent in two coordinate systems. The geometric
vertical direction cosine is for flight geometry, projected markers and
sampling the sky. Its apparent counterpart is for refracted directions,
physical disk limbs and the final screen ray. Local terrain still occludes
the resulting scene. A panorama is a silhouette, not an elevation model.

For a spherical stratified atmosphere, the [refractive invariant](https://aty.sdsu.edu/explain/atmos_refr/invariant.html)
gives cos(dip) = n(0) R / [n(h) (R + h)]. Take R = 6371 km and the same
1.65 m minimum eye height as the daylight field. For a clear standard
troposphere use a [dry visible refractivity](https://emtoolbox.nist.gov/wavelength/documentation.asp)
of 278 parts per million at sea level, scaled with the
[standard density profile](https://www.grc.nasa.gov/www/k-12/airplane/atmosmet.html).
With refraction off this reduces to the geometric tangent. Invert the
engine's own refraction transform once to obtain the geometric direction.
Do not add the conventional sunrise allowance a second time. The model
does not predict local inversions, mirages or the height of nearby terrain.

Cull unresolved sources by center and resolved bodies by angular extent.
A screen-space glare radius is only a viewport margin. Mask direct light
(including the Milky Way, lines and meteor effects) by pixel coverage in
the existing sky composite. Scattered light from air in front of the limb
remains visible, including during twilight. The diffuse field retains its
straight-ray integration. Version E held direct extinction fixed at its
horizontal value for negative geometric altitudes.

The browser regression follows Venus across both sides of the old 24°
zoom discontinuity at two elevations. The refraction check covers the
geometric limit and round-trip consistency. The scene display check covers
partially occupied pixels and the separation of direct and diffuse light.

## Refracted grazing paths (F)

Atmospheric refraction can lift a body whose geometric altitude is
negative into view. The [USNO rise and set convention](https://aa.usno.navy.mil/faq/RST_defs)
uses about 34 arcminutes at a level sea horizon. The obstruction itself
remains opaque. F uses E's apparent tangent and pixel coverage for direct
light. Exposure, lens zoom and the selected photograph do not move it.

### Direct columns

The [offline integrator](../tools/prepare-grazing.py) uses the
[refractive invariant](https://aty.sdsu.edu/explain/atmos_refr/invariant.html)
and [air mass as a path integral](https://siebrenvanderwerf.nl/docs/2008_Airmasses_AO.pdf).
For apparent altitude a, b = n(r) r cos(a). Integrate density against
ds = dr / sqrt(1 − (b / (n(r) r))²). A ray starting downward traverses the
layers below the observer twice, once on each side of the tangent. A
square-root change of variable removes the singularity. The 22 km thin
ozone shell is crossed once. The observer's pressure and altitude transform
select the ray. This preserves existing astrometry while approximating
a standard clear atmosphere.

Positive geometric altitudes retain their calibrated columns. At negative
altitudes multiply each horizontal column by the corresponding ratio of
integrals. The molecular and particle density scales are 8.2 km and 1.5 km.
For the Sun the aerosol term uses the [daylight layers](../tools/solar/aerosols.h)
including the free troposphere and stratospheric sulfate. Applying the
boundary layer scale height to a high-altitude background overestimates
the relative increase at the limb.

Run `python3 tools/prepare-grazing.py` from the project root with NumPy
and a C++17 compiler. The fit is in log column ratio, constrained to zero
at true horizontal, with a separate validation grid of 154 heights and
93 directions each. Maximum relative errors against this numerical model
were 0.009% for gas, 0.052% for the exponential aerosol, 0.006% for ozone
and 0.37% for the Sun's layered aerosol, rounded up. These quantify fit
accuracy only. Local temperature gradients and aerosol loads can have
substantially larger effects.

The native engine and flight kernel include the generated header. The
Gaia vertex shader and meteor tables use the same coefficient set in JS.
The spectrum grid adds 64 negative intervals while retaining every upper
hemisphere node. The train cache inverts the elevation bend locally.
Point sources can fall below the contrast threshold before setting.
Projection is tested separately from the presence of bright pixels.

### Disks and foreground

For resolved objects sample log RGB transmission at the apparent center
and one radius above and below it, interpolating quadratically over
the surface. Exterior samples are only a continuation for interpolation.
The geometric mask always blocks the hidden portion. Estimate the visible
fraction of illuminated area for glare using a circular segment for the
Sun and illuminated chords for the Moon. This neglects local relief and
limb darkening. Residual optical scatter can cross the opaque edge after
the direct signal is masked.

F filled gaps between the Earth limb and the photo with an estimated
distant surface. At twilight it produced a second skyline across otherwise
continuous atmospheric light.

## G · One visible skyline

The opaque Earth still blocks direct rays at the same apparent dip.
The [sky compositor](../site/sky/horizon.js) leaves diffuse atmospheric
light continuous. For the grazing solar field, the weight of the colour
reconstruction now goes to zero at both edges of its support over the
existing angular filter width. This preserves raw scene colour where
foreground alpha is fractional, even for saturated sunrises.

A panorama taken from a hill can show open sky below the visible horizon
of a sea-level observer. The [offline preparation](../tools/prepare-surfaces.py)
extracts the lowest sky texels from the installed masks and fits a
periodic envelope in sine altitude. The fit minimizes the sum of squared
lift and a penalty on second differences, subject to covering each gap
and the bilinear filter footprint. It keeps details in the photograph.
Each of the two affected panoramas needs 128 bytes. Atlantic Cliffs
already covers the limb.

The [terrain transform](../engine/src/terrain.c) raises the photo only
where its fitted depression exceeds the observer’s apparent dip. The
adjustment tapers to zero by a vertical direction cosine of 1/3. Its
inverse maps radiant checks into the original texture. The renderer
caches the corrected vertices by panorama and dip. Changing the camera
does not rebuild them. No per-frame mask, framebuffer or pass is added.

This fit reconciles a generic background with Earth curvature. It cannot
predict the real skyline of the selected location. The remaining edge
uncertainty comes from the source masks, the mesh interpolation and the
sampling of partially covered texels. Astronomical positions, refraction,
extinction, air columns and incident light use the original observer.

After changing panorama masks, run `python3 tools/prepare-surfaces.py`
to regenerate the surface atlas, horizon profile and sightline coverage
together. Each panorama keeps its own `coverage.bin`. The native
[terrain test](../tools/check-terrain.c) checks monotonicity, inversion
and wraparound. [Browser checks](../tools/browser/illumination.mjs)
compare the rendered ridge, the picking mask and Venus at two elevations.
