# Reconstructing the scattered sky

The atmosphere mesh remains useful for the night background, contrast and meteor flashes. Its first ring above the horizon is at about 4.8°. It misses the solver samples at 1°, 2° and 3.5°. Linear shading across these large triangles creates visible slope changes before quantization. Output dithering cannot recover the missing directions.

## Angular sampling

[The shared dome](../engine/src/sky_dome.c) uses the native spectral table's sightline elevations and azimuths relative to the Sun. It accounts for the finite-width horizon reflection when translating them back into viewing angles. The [dust field](zodiacal-light.md) requires finer sampling away from the Sun. Subdividing the native intervals in thirds preserves the transfer knots and samples 78 azimuths and 49 elevations. Each direction retains its own lunar separation. The horizon has a zero vertical derivative for reflection and the zenith collapses to one direction.

Cubic Hermite reconstruction uses [weighted harmonic slopes](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html) on each axis, with a periodic join across the solar meridian. A channel that reaches a local extremum has zero slope there. This avoids the ringing that unconstrained cubics can produce across a steep twilight gradient. Each interval is interpolated in physical angle. We resample onto a 108 × 97 texture with elevation proportional to row index squared, following the horizon concentration in [Hillaire, 2020, section 5.3](https://sebh.github.io/publications/egsr2020.pdf#page=4). Those dimensions and the refresh cadence are engineering choices.

## Light and display

Let B be the residual natural background plus artificial light, S the sum of scattered sunlight, [moonlight](moonlight.md), direct and scattered zodiacal light and [differential Galactic scatter](galactic-light.md), and D the observer and exposure response into linear scene RGB, with one fixed sky meter.

- The atmosphere mesh supplies D(B), live flash lighting and the Milky Way's diffuse gain. Visibility and exposure still use physical B + S.
- The signed half-float texture stores D(B + S) − D(B). The difference is formed after mixing and applying the nonlinear response. Applying D to S alone would double-count adaptation.
- The [atmosphere shader](../engine/data/shaders/atmosphere.glsl) inverts the viewer's stereographic projection and adds the texture at the incident ray, before the direct horizon treatment. Terrain reflections sample a separate pre-exposure output of the same angular calculation. The texture stays active on moonless nights to show the celestial field.

The [atmosphere cache](../engine/src/sky_frame.c) refreshes the mesh, dome and grazing paths together. At normal playback the refresh interval is 0.25 simulated seconds for active solar or lunar scattering and two seconds for the slower dust field. Pausing, changing the site or pollution, and crossing either source cutoff force a current field. Camera motion and meteor events never invalidate it. The angular cache is separate from the clock used for positions, exposure and stellar contrast.

## Highlight colour at the display

The [shared output transform](../site/sky/scene-display.js) keeps the
luminance response and adapts the RGB direction about neutral at that
luminance. A hard intersection with the upper face of the RGB cube
would give neighbouring blues an identical blue channel even as their
luminance changed. Apply a smooth compression along this direction
before the final sRGB encoding and dithering.

For a post-shoulder luminance Y, let R = 1 − Y. Limit saturation at the
black boundary first. Let U be the resulting peak channel above Y.
The width W is the smaller of half R and four sRGB steps converted with
the inverse sRGB slope at white. For U up to R − W leave the colour
alone. Above that point use

    E = U − (R − W)
    S = 0.75 W
    U' = R − W + S E / (S + E)

Rescale the chroma vector by U'/U. The slope starts at one and stays
positive for W > 0. The remaining quarter of the interval allows for
output rounding. Near white the interval narrows so achromatic glare
can still reach white. The intermediate horizon fit uses W = 0 for
the exact gamut intersection. Soft compression happens once on the
completed frame, regardless of where the light originated.

The margin is an engineering choice for an eight-bit target. The
[ACES gamut compression specification](https://docs.acescentral.com/rgc/specification/)
illustrates a protected inner region and a continuous transition.
This shader uses linear sRGB and fixed Y, with its own rational function.
It preserves the RGB direction about grey, which approximates perceived
hue. Saturation must change for colours outside the display gamut.

## Verification

Run `python3 -B tools/check.py --browser ui` to check night isolation, finite storage, periodic symmetry, zenith closure, the two 2033 twilight scenes, terrain, visibility, the Moon and flashes. Add `--rebuild` for [native changes](../CONTRIBUTING.md#verifying-the-viewer). The twilight check samples three strips on the final display across the old mesh ring. It requires visible colour contrast while bounding the change in slope.

The angular field is finite, bilinearly filtered and stored at half precision. Very weak contours can still arise during 8-bit display conversion or compression. This reconstruction does not increase the accuracy of the underlying atmospheric inputs.
