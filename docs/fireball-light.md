# Fireball light

The [flight solver](../physics/flight.c) sets the emitted visual power and computes direct extinction for each part of the flight. The [meteor spectrum](../site/meteor/meteor-spectrum.js) combines the prompt continuum, metal lines and atmospheric bands. The [European Fireball Network](https://www.aanda.org/articles/aa/pdf/2022/11/aa44184-22.pdf#page=13) describes the 100 km convention for meteor magnitudes. [NAOJ spectra](https://prc.nao.ac.jp/extra/uos/ja/no09/) illustrate how the emission changes between meteors.

## Two paths through the same air

1. The visible head and direct ground illumination use the received light. A horizontal surface receives the positive vertical projection of the beam. The visible head alone has the animation envelope.
2. The diffuse path starts with a separate signed linear RGB signal. The flight power in units of the zero-magnitude power, multiplied by (100 km / range)², sets its luminance in vacuum. Playback integrates the RGB channels over exactly the same centered frame window as the direct light. Each unit of relative V flux becomes 2.54 µlx before native transport.

[Directional transport](../tools/solar/directional.h) handles the common outgoing transmission, molecular and aerosol scattering, higher orders and reflecting ground. See [daylight](daylight-exposure.md) for the atmospheric profile and [moonlight](moonlight.md) for scattered celestial light. The [finite source](../tools/solar/fireball.cpp) supplies the incoming beam. At each point along a ray, recompute the source direction, distance and transmission, including Earth blockage. If D is the head-to-observer distance and r the head-to-scatterer distance, the first-order contribution per unit vacuum illuminance is

    ∫ (D/r)² T(head to point) T(point to observer)
        × Σᵢ βᵢ,sca pᵢ(angle) / (4π) ds

The phases have spherical mean one. The angular field excludes the direct image of the source and its optical glare. The solver includes ten scattering orders with the same moment closure and 0.10 ground albedo as the solar calculation. The geometry follows the two paths of a [finite light source](https://arxiv.org/pdf/2302.00715#page=5). Spectral extinction and higher orders follow the principles of [scattered moonlight calculations](https://arxiv.org/pdf/1310.7030#page=5). These references constrain the physics. They do not validate the absolute visual impression of a flash.

## Runtime

The clear atmosphere has azimuthal symmetry around the vertical. Each source response is even in relative bearing. The [table builder](../tools/solar/fireball.py) transforms the 32 bearings into a mean and 20 cosine harmonics, tapering the highest terms to limit ringing. A weighted singular value decomposition compresses the grid for delivery. The [native implementation](../engine/src/meteor_illumination.c) expands a row on first use at a site. Entries depend only on the site height and the emitter height and elevation bin. Changing sites invalidates rows by key. Neither the sky clock nor the camera affects the cache.

Each frame starts empty. Deposit each exposure into its four adjacent height and elevation cells. A rotated harmonic of relative azimuth factors into a cosine pair and a sine pair. This allows every source to add its own power and direction before the transfer multiplication. Apply the response once per occupied cell and evaluate one summed field on the existing sky mesh. There is no brightness threshold, selection of a brightest subset or per-pixel loop over meteors. Current scene generation and Earth occultation still determine which flights exist.

Integrating the azimuthal mean against 2π μ dμ, with μ the sine of the viewing elevation, gives diffuse horizontal illuminance. Integrate the same linear interpolant used by the sky. The ground receives this plus direct light. The contrast calculation excludes a head's own contribution from the total. The [observer](observer-pipeline.md) retains the steady exposure, flash response and separate retinal glare. The event rate and the observing planner remain independent of these transient increments.

## Rebuild

Use the pinned inputs described in [daylight exposure](daylight-exposure.md), including cie.csv and scia.dat. Set INPUTS to their absolute directory. Use C++17, Node and Python with NumPy and SciPy. Run from the project root. The offline solver writes intermediates only in the scratch directory.

```sh
project="$PWD"
cache=$(mktemp -d)
c++ -O3 -std=c++17 -pthread tools/solar/fireball.cpp -o "$cache/finite"
(
    cd "$cache"
    python3 -B "$project/tools/solar/fireball.py" solve ./finite "$INPUTS" 4
    python3 -B "$project/tools/solar/fireball.py" pack
)
python3 -B tools/build-engine.py
python3 -B tools/check.py
```

Keep the generated header in sync with spectral-basis.js and the atmospheric profile. Test additivity across source brightness, rotation, observer elevation, integration of the sky against the horizontal plane, grazing rays and clearing the final flash. Changes to the aerosol profile require rebuilding both distant and finite transport.

## Limits

The solver treats a flight as an isotropic point at its sampled position during one frame. It uses a 0.2 km inner numerical cell, straight paths in a spherical atmosphere and 12 wavelength samples. Direct occultation uses the existing refracted Earth limb. The transient sky follows the mesh's reflected continuation below horizontal. The highest uncertainty is near the source, in grazing rays and for unusual low-altitude events. Within each RGB channel the transfer uses a representative mixture of the nine emitters from the flight study. Every sample still supplies its own intrinsic signed RGB. Three channels cannot preserve all spectral differences. A change to the emitter model warrants checking that mixture again.

This is an open-site irradiance calculation. The panorama has no moving shadow map or per-material spectrum. Wakes, persistent trains and eye glare do not inject a second copy of the prompt light. The existing observer lift for transient flashes remains a display approximation.
