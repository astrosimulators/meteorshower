# Galactic illumination and atmospheric scattering

The stars that form the Milky Way can illuminate the ground and scatter
light into other parts of the sky even when the camera points away from
them. This calculation concerns those paths. The visible point catalog
and detailed Milky Way keep their existing rendering and contrast calibration.

## One input for each light path

[Masana et al. (2021), sections 5–6](https://arxiv.org/pdf/2101.01500)
distinguish integrated starlight, diffuse Galactic light, zodiacal light
and airglow before applying terrestrial transport. Diffuse Galactic light
has already scattered off interstellar dust. Scattering by the atmosphere
of Earth is a subsequent process. [Noll et al. (2012), section 3.3](https://arxiv.org/pdf/1205.2003)
describe integrating the incident starlight distribution over the sky.

[prepare-galaxy.py](../tools/prepare-galaxy.py) reconstructs integrated
starlight from Gaia DR3 and supplements it with missing bright Hipparcos
stars before building two products. The previous [astrogo map](https://github.com/TuSKan/astrogo/releases/tag/starmap-v2)
informed the choice of bands and resolution. The build uses the ESA measurements directly.

* The direct display uses the original masked, reconstructed and contrast
  enhanced ring mesh. Its stars brighter than the catalog cutoff are drawn
  separately. The alternative image atlas remains a mutually exclusive
  display option.
* The illumination input uses the **original unmasked V sum** including the
  bright stars once. Adding the resolved point list here would duplicate
  its flux. A single diffuse dust term, shared with the mesh, uses the
  broad stellar background before any lane enhancement. The latitude
  dependence is a V-band approximation to the blue trend reported by
  Toller in [Leinert et al. (1998), Table 39](https://aas.aanda.org/articles/aas/pdf/1998/01/ds1449.pdf).
  The catalog already includes interstellar extinction.

The app's V=0 calibration assigns 2.54 µlx to a zero-magnitude source.
The incident means are 84.013 µcd/m² for stars and 16.073 µcd/m² for
the dust proxy in equivalent visual units. These are above-atmosphere
values averaged over all directions.

## Rebuilding the inputs

Use the [ESA Gaia archive](https://gea.esac.esa.int/archive/) with ADQL and CSV output
including the header. Save the following aggregate in a directory named 'cells'.
The source identifier encodes the order-8 nested HEALPix cell in its top bits.
For chunked exports insert a WHERE clause before GROUP BY for each disjoint
interval of cells [a, b). Use inclusive source_id bounds a × 2^43 and b × 2^43 − 1
as integer literals. Cover cells 0 through 786431 once. We used batches of
8192 or 16384 cells. Verify the row limit permits the complete result.

```sql
SELECT source_id/8796093022208 AS cell,
       COUNT(*) as n,SUM(phot_g_mean_flux) AS gf,
       SUM(phot_g_mean_flux*(1+0*bp_rp)) AS known,
       SUM(phot_g_mean_flux*bp_rp) AS colour_sum,
       SUM(phot_g_mean_flux*POWER(10,0.4*(0.01448-0.6874*bp_rp-0.3604*bp_rp*bp_rp+0.06718*bp_rp*bp_rp*bp_rp-0.006061*bp_rp*bp_rp*bp_rp*bp_rp))) AS bf,
       SUM(phot_g_mean_flux*POWER(10,0.4*(-0.02704+0.01424*bp_rp-0.2156*bp_rp*bp_rp+0.01426*bp_rp*bp_rp*bp_rp))) AS vf
FROM gaiadr3.gaia_source
GROUP BY cell
```

Save the following selection in a sibling directory named 'bright'. We split
at G = 7.5, 8, 8.3, 8.55, 8.75 and 8.9 using inclusive lower bounds.

```sql
SELECT ra, dec, phot_g_mean_mag AS g
FROM gaiadr3.gaia_source WHERE phot_g_mean_mag < 9
```

With NumPy, SciPy, Astropy and astropy-healpix installed, supply the parent of
both directories and the pinned [Hipparcos extract](../ASSETS.md#catalog-build).

```sh
python3 tools/prepare-galaxy.py /path/to/queries /path/to/heasarc_hipparcos.tdat.gz
python3 -B tools/check-galactic-input.py
node tools/check-galaxy.mjs
```

The import checks 1,811,709,771 records, full cell coverage and 177,426
unique bright positions with magnitudes. We sum measured G flux with the
Gaia DR3 Johnson colour relations. Stars without BP−RP use a flux-weighted
local colour estimate. This conversion is approximate for extreme colours.
We propagate V < 7 Hipparcos positions to 2016.0 and use a 5 arcsecond match.
We add the 74 unmatched stars once. Approximate catalog positions can affect
a handful of matches. Summation order and libraries can change rounding.
Archive exports are offline inputs. The viewer needs only the two fitted fields.

## Reference and transport

Let G be this combined input, and g its solid-angle mean. The existing
[night reference](airglow.md) and ground exposure already represent a
typical dark sky. Their isotropic Galactic shares are uncertain. Treat the
response to g as included in that calibration. Let K be the atmospheric
in-scattering operator and T the slant transmission. In linear light,

* The directional background changes by K(G − g).
* The horizontal illuminance changes by the integral of
  T(G − g) + K(G − g) over the upper hemisphere with cosine weighting.
* The detailed direct sky stays with the star and Milky Way renderers.
  There is no extra T(G − g) layer under them or in the detection threshold.

Negative changes must survive until combined with the reference. Clipping
each correction individually creates a net brightening. A uniform Galactic
sky must reproduce the reference. This differential calibration predicts
variation with orientation. It does not recover an absolute decomposition
of the empirical dark reference or the direct masking by a bright star cloud.

The generator averages equal-area HEALPix cells to order 5 and smooths
with a 4° Gaussian in chord distance. Symmetric normalization preserves
constant fields and total flux. It removes the small solid-angle mean
error introduced by cube interpolation before rounding to 1/64 µcd/m².
The smoothing scale is a numerical choice for the broad scattering and
illumination integrals. It never blurs the direct image.

[galactic.c](../engine/src/galactic.c) samples the six signed cube faces
using geometric horizontal axes expressed in ICRS. [celestial.c](../engine/src/celestial.c)
projects this input and [zodiacal light](zodiacal-light.md) onto the same
linear atmospheric response. Only the zodiacal term has an Earth–Sun
distance or dust-season correction. The stellar component uses the less
reddened of the two tabulated solar continua normalized to unit CIE Y.
The mean stellar spectrum is redder than sunlight in the red part of
the optical range, as discussed by Noll et al. This choice approximates
broadband transport. Individual stellar spectra and local dust colours
are unresolved. Ground colour is more sensitive than sky colour to this
assumption because the ground also receives direct light.

The existing observer cache serves both horizon branches, scene colour,
contrast, the visibility-weighted rate and meteor lighting. The planner
integrates the same input at the zenith with reduced azimuth sampling.
Camera position in the viewport, zoom, point culling, atlas selection
and the display toggle do not change the incident sky. The global meteor
population retains its fixed reference. No additional GPU draw or texture
is required.

## Verification

Run `python3 -B tools/check-galactic-input.py` with the generator dependencies
for the uniform-field, one-star and dust tests. Run `python3 -B tools/check.py`
for the native checks including signed transport, cube edges, planner,
irradiance, site elevations and the zodiacal calibration with a zero map.
The [startup loader](../site/sky/sky-data.js) installs [the signed field](../site/skydata/galactic-light.bin) before the first sky calculation. Regenerate the site stamp after changing the data.
