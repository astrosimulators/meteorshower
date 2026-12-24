# Clear-sky atmosphere baseline

Version S is the accepted clear-sky model for the simulator. Keep its
appearance and calibration stable during maintenance. Reopen a model choice
when a reproducible observation, a numerical discrepancy or an implementation
defect identifies a specific problem. Record the site, UTC, observer height,
view, sky settings, expected behavior and supporting evidence. Identify
which stage introduces the discrepancy before changing the model.

## What the simulator predicts

The [observer pipeline](observer-pipeline.md) traces each contribution from
emission through transport, perception and display. It distinguishes light
received by a surface from the contrast seen by an observer. A calibrated
luminance or illuminance can be compared before rendering. Display brightness
also depends on the assumed observer, framing, tone curve and screen.

| Contribution | Physical treatment | Limit of the approximation |
| --- | --- | --- |
| [Daylight and twilight](daylight-exposure.md) | Spectral scattering tables for clear air and a measured twilight normalization | One aerosol profile. Zenith observations constrain a subset of elevations and solar depressions. |
| [Moonlight](moonlight.md) | Phase-dependent illumination using the shared distant-source field, with a separate direct beam | The eye’s veil and displayed glare are observer approximations. |
| [Airglow](airglow.md) and [artificial skyglow](artificial-skyglow.md) | Site profiles with a dark reference and a linear artificial excess | Annual mean emission and representative lighting. No local weather or light-source map. |
| [Zodiacal light and gegenschein](zodiacal-light.md) | Directional field with a fixed reference allocation | Fine seasonal structure is unresolved. |
| [Galactic light](galactic-light.md) | Direct starlight and Milky Way imagery, differential atmospheric scatter and integrated ground illumination | The scattering field is smoother than the direct catalog. |
| [Fireballs](fireball-light.md) | Separate direct and scattered paths from the same exposure, including faint sources | Finite, isotropic emitter with an approximate spectrum. No material-specific moving shadows. |
| [Terrain and horizon](daylight-surfaces.md) | Direct and diffuse surface illumination, refracted limb and panorama coverage | Photographs retain baked lighting. Local distances and surface orientations are estimated. |

## Invariants for future work

* Count each light path once. Terrain receives incident light. The observer’s
  veiling luminance, flash lift and tone response cannot add energy to it.
* The sky mesh carries the base response. The [directional texture](sky-reconstruction.md)
  carries the difference between the complete and base responses. Preserve
  the two limits at Earth’s tangent when regenerating any angular tables.
* At a fixed site and instant the planner and viewer share source geometry.
  The planner samples the zenith. Directional contrast, whole-sky sampling
  and the in-view rate serve different purposes. Camera motion and zoom
  must leave the simulated meteor population unchanged.
* Sum weak emissions before applying the visual response. Clearing the last
  flash must restore the steady field. Wakes and trains have their own
  emission and visibility, without repeating the head’s deposited energy.
* Keep the dithered atlas available for a missing or invalid Milky Way
  catalog. A release contains a single atmosphere implementation. Historical
  comparison viewers live outside the package.

## Verification

Run the [build and checks](../CONTRIBUTING.md) on the same source revision.
The [illumination tests](../tools/check-illumination.c) pin scattered RGB
and horizontal lux for three reference geometries and verify rotation,
addition, hemisphere integration and clearing. The reference numbers detect
implementation drift. They reproduce the accepted numerical solver.
Field validation requires independent measurements. The [observer tests](../tools/check-stellar-contrast.c)
check contrast, glare, terrain color, solar continuity, grazing rays and the
separation of incident and adapted light.

Compare equal-time frames against the accepted version with a fixed
camera and repeatable flight samples. Include daylight, twilight, a dark
sky, a bright Moon, city light, the Galactic center, the opposition region,
a low fireball, multiple weak sources and the frame after the last flash.
Check all three panoramas, zoomed and wide views, and multiple elevations.

Alternate baseline and candidate in the same browser at matched buffer
dimensions. Record frame intervals, CPU time, renderer, active heads,
trains, capacity drops and context loss. Include sustained slow and fast
storms, panning and zoom, with the clock advancing. Keep device and
simulator measurements separate. Repeat anomalous runs and retain them
in the results.
