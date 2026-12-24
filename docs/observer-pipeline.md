# From incoming light to the screen

A source owns the light it emits. The atmosphere and sightline determine what
reaches the observer. The observer estimates visibility, perceived brightness
and colour. The renderer projects those signals and maps the composed scene
to the display. The stages describe ownership, so a shader can evaluate more
than one stage without another render pass.

## 1. Source and transport

* [Source preparation](../engine/src/sky_sources.c) supplies the same solar,
  lunar and celestial geometry for the private planner and live observer.
  The planner samples natural zenith luminance. It adds the user’s artificial
  increment once when the chart opens. The live sky uses the angular profile.
* [Sky photometry](../engine/src/skybrightness.c) sums directional luminance
  in cd/m². The [sky frame](../engine/src/sky_frame.c) also keeps
  horizontal illumination and direct beams in lux. Ambient light includes
  scattering from sources outside the frame. [Galactic illumination](galactic-light.md)
  shares the celestial field with zodiacal light. The direct Galactic sky
  stays in the star and Milky Way layers.
* [The sky dome](../engine/src/sky_dome.c) records incoming daylight at the
  same knots used for the sky image. One texture unit of incident RGB
  represents 16 cd/m² for neutral light. [Terrain](../engine/data/shaders/terrain.glsl)
  samples this field before applying its own material response and exposure.
  The photographs contain baked lighting and estimated depths, so reflections
  and relighting remain approximations.
* [Flight packing](../site/meteor/meteor-packing.js) retains two signals.
  [Playback](../site/meteor/flight-exposure.js) integrates both over the same frame.
  Use `receivedFlux` and `receivedColor` for direct illumination, `emission` for
  [atmospheric scattering](fireball-light.md) and `flux` and `color` for the visible
  head. Range enters both signals. Extinction enters each path once.
  Only exposures touching a fade boundary need a separate visual integral.
* [Train emission](../site/meteor/train-emission.js) owns the empirical yield
  from mass per unit length. The visual transfer in [train display](../site/meteor/train-display.js)
  operates downstream. Keep the visibility bounds conservative when changing
  a source yield. The yield is relative and does not specify absolute photon counts.
* [Terrain coverage](../engine/src/terrain.c) uses level-zero panorama alpha
  for the picker, rate estimate and direct disk visibility. Disk sampling
  integrates the illuminated portion remaining above Earth's limb.
  The mask covers gaps in the silhouette. It does not supply a 3D shadow map.

## 2. Observer

* [Visibility](../engine/src/visibility.c) defines the optical veil and
  thresholds for point, finite and diffuse targets. Only visibility and
  appearance use this veil. Keep optical glare out of horizontal lux.
* [Sky colour](../engine/src/skycolor.c) owns the exposure from ambient
  illumination, the local veiling field, the Moon's resolved and unresolved
  responses and masking by flashes. A ridge can block direct lunar glare
  while the sky above the ridge still scatters moonlight. See [moonlight](moonlight.md).
* The [field meter](../engine/src/tonemapper.c) collects the visible field
  and compact sources. It settles once per frame. Its fitted maximum and
  magnification response preserve the existing point and diffuse calibration.
  Never feed the resulting effective peak back into a source or a sky survey.
  [Sampling](../site/sky/appearance.js) describes screen and pointer sensitivity.
* [Point response](../engine/src/core.c) takes a received magnitude,
  apparent direction and angular speed. Stars and ordinary unresolved planets
  share the same catalog ceiling. The [native head pass](../engine/src/prototype.c)
  writes contrast, gain and chroma to the active light record for each head
  that needs them. The [overlay](../site/meteor/meteor-scene.js) consumes that
  frame's results before the light buffer is replaced. A fresh head and its
  prompt streak exclude their own flash. The remaining prompt streak after
  flight uses the total flash field. Cooled wakes and trains use extended
  target contrast against the steady field and compose with the lit sky.
  The flash response remains a field approximation.
* Planning uses zenith conditions. The visual event sampler represents
  counted meteors at a site and time. It stays independent of pan and zoom.
  The [rate estimate](../site/sky/field-of-view.js) integrates over this
  population using the actual camera and panorama. It remains an expectation
  with finite angular sampling, so small gaps can be missed.

## 3. Projection and output

[Atmosphere rendering](../engine/src/modules/atmosphere.c) reads the live
snapshot to populate the mesh, directional texture and horizon. The latter
two use the same conversion from mixed light to adapted scene RGB. The
[shared grid](../engine/src/algos/sky-grid.h) fixes the two limits at
the tangent and constrains reconstruction sizes at compile time.
[Disk projection](../engine/src/disk_glare.c) converts angular profiles to
screen footprints. The [horizon](../site/sky/horizon.js) interpolates in
scene space. The [compositor](../site/sky/scene-display.js) applies the
final white adaptation, gamut fit, encoding and dither. Exposure-only changes
must leave the incident field, solved flights and deposited mass unchanged.

Run `python3 -B tools/check.py --browser webgl` for the native, JavaScript and
shader checks. Add `--rebuild` for [native changes](../CONTRIBUTING.md#verifying-the-viewer).
Native and shader tests share [reference samples](../tools/exposure-samples.mjs)
at three daylight weights. Regenerate [mask coverage](daylight-surfaces.md)
whenever the panorama alpha changes.
