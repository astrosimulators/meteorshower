# Scientific and rendering decisions

Use these decisions to locate the stage that can explain a discrepancy.
The linked model notes own numerical values, sources, uncertainties and
reproduction instructions. Update a decision when its rationale changes.
Include the observation or measurement, affected invariants, tradeoffs and
a check that would detect a regression.

## Observing sites

A single French starting location missed the strongest maximum in many
annual returns as the time of the peak moved around the clock. An automatic
suggestion is a simulated viewpoint. The [planner](../site/sky/observing-planner.js)
pairs each peak with its own site. Use the curated site for the primary
peak of a historical or forecast storm. Rank sites for each annual peak
and for secondary storm peaks. The same site may win more than once.

Filter the [candidate sites](../site/sky/observing-sites.js) by the map’s
geometric rule, Sun at or below −12° and radiant above 0°. Rank eligible
sites by `sin(h) × r^(LM − 6.5)`, the relative visual rate from the
[IMO Handbook, equation 7.2](https://www.imo.net/files/books/Handbook_for_meteors_observers.pdf#page=141)
for a common ZHR, unobstructed field and standard observer. Use the
return’s reference population index and the simulator’s [limiting magnitude](../site/sky/photometry.js)
from [natural zenith light](../site/sky/night-light.js), including twilight,
moonlight and diffuse sky. That brightness conversion is a model estimate.
The candidate order breaks exact ties. A change in camera, artificial
light or shower edits cannot move the observer. Weather, actual urban
lighting, terrain and site access are outside the ranking.

The catalog reuses six event viewpoints and adds approximate geographic
positions and elevations from the following site descriptions and tables.

- NOAA stations at [Mauna Loa](https://gml.noaa.gov/obop/mlo/),
  [Point Barrow](https://gml.noaa.gov/grad/brw/barrow.html),
  [Tiksi](https://gml.noaa.gov/dv/site/site.php?code=TIK) and
  [Summit](https://gml.noaa.gov/dv/site/index.php?stacode=SUM)
- Observatories at [Mont Mégantic](https://www.astrolab.qc.ca/wp-content/uploads/2020/04/OMM.pdf#page=14),
  [Pic du Midi](https://arxiv.org/pdf/0908.2699#page=1),
  [Maidanak](https://arxiv.org/pdf/1205.2837#page=24),
  [Xinglong](https://pmo.cas.cn/xscbw/twxb/xbll/2024_65/2024_65_2/202404/P020240406444522688534.pdf#page=2)
  and [Nobeyama](https://www.miz.nao.ac.jp/veraserver/network/ant_nobeyama.html)

When extending the dates, showers or catalog, run the [browser coverage
check](../tools/browser/location-policy.mjs) with `python3 tools/check.py --browser ui`.
Every supported peak must have an eligible site, including curated views. A
private observer and independent sky samples keep the result independent
of candidate order and leave the live view unchanged.

## Observing time and place

A new shower opens at the primary peak and its recommended site.
Changing the year always seeks that year's primary peak. On the map
this also updates the recommendation until the visitor chooses a site.
A map click, a keyboard pin or a search result keeps UTC and pins the
site for that shower, even if it matches the recommendation. A peak card
selects both its instant and site and resumes automatic recommendations.

The timeline always preserves the site and this choice, including across
year changes. A shared view or cancellation restores the exact coordinates
and UTC. The optional `follow=peaks` flag preserves what the next map
year change will do. Coordinates alone count as a pin.

The overview is determined by the event, longitude and selected UTC before the
planner checks its cache. Keep the whole event when the local window overlaps
any peak, extending the noon boundaries to include the selected instant. Keep
remote dates bounded with a way back to the event. Zoom and dragging operate
within that overview. A shared link and a reopened chart must agree.

Reject duplicate fragment keys before parsing values. A preset shortcut accepts
only the shower and optional annual year. A full view ignores unrecognized
single fields, keeping the observation intact when optional fields are added.

Use the session's current point for every location caption. Resolving a city
name updates those captions without moving the observer. Window shading describes
geometry even at zero activity. All rate displays use the same count and reason
for unavailability. Keep a saved override distinct from a change in the current
year's number, since matching a preset does not clear an override.

The [planner](../site/sky/observing-planner.js) samples the Sun and radiant
on the same five-minute grid, refining bracketed crossings to one second.
The [intervals](../site/sky/observing.js) intersect solar altitude ≤ −12°
with radiant altitude > 0°. This geometric window also covers low radiants.
The [IMO visual guide](https://www.imo.net/observations/methods/visual-observation/major/)
recommends about 20° for a useful watch. The projected rate drops toward
the horizon and the simple sine correction becomes less reliable there
([IMO Handbook §7.3](https://www.imo.net/files/books/Handbook_for_meteors_observers.pdf#page=143)).

## Population and field of view

The simulated population represents counted events for an observing site,
time and shower. Sky conditions at that site influence the sample. A camera
move changes which events can be seen. Resampling on zoom would change the
storm itself and erase continuity when panning back.

Keep the [event distribution](../site/meteor/meteor-sampling.js) independent
of the camera. Apply projection, terrain and field-dependent detection to
the [in-view estimate](../site/sky/rate-estimate.js) and visible playback.
The estimate is an expectation over a finite sample. Compare against
[forward projection](../tools/check-field-view.mjs) and check
[ordered playback](../tools/check-stream.mjs) and [session transitions](../tools/check-session.mjs).

## Flight and afterglow

The flight integrates erosion and discrete breakups along a single chord.
Hold material and trajectory fixed during the mass fit so each trial tests
the same physical event. Retain the time and location of deposition.
Different emission channels and viewing thresholds can separate a continuous
flight into apparently distinct glowing sections. Counting the gaps as
explosions would overstate the breakup rate.

Keep smooth maxima, abrupt flares, visible afterglow sections and persistent
trains separate in measurements. Camera exposure, cadence and event selection
can bias each count. Use [the physical model and its limits](physics-audit.md#why-two-bright-sections-can-appear)
and [controlled survey](../tools/check-flight-morphology.mjs). Use simulated
fractions to detect regressions. Estimating shower frequencies requires
independent observations.

## Light transport and perception

Three stages own different quantities in the [observer pipeline](observer-pipeline.md).

1. Emission and transport determine received light. Direct and scattered
   light follow different paths. Terrain responds to incident illumination.
2. The observer uses local background, target size and motion to determine
   contrast and perceived color. Optical veiling affects detection.
3. Projection and display determine screen coverage, composite light and
   compress highlights. These choices depend on the display.

Feeding a tone-mapped value into illumination would change the terrain
when adjusting the display. Adding optical glare to scattered light would
count part of the brightening twice. Preserve the native and JavaScript
[reference comparison](../tools/check-appearance.mjs) and test the
[compositor](../tools/browser/scene-display.mjs) with the WebGL suite.

## Clear atmosphere and horizon

The [accepted clear-sky baseline](atmosphere-baseline.md) uses shared
source geometry and direct paths. A physical ray can be blocked by Earth,
refracted into view or hidden by nearby terrain. A screen-space height
cutoff would let zoom change visibility. Keep these tests in their
respective coordinate systems. Preserve the [grazing paths](daylight-surfaces.md#refracted-grazing-paths-f)
and the two sides of the tangent when regenerating tables.

Match site, elevation, UTC, view, sky settings and panorama before comparing
renders. Separate source errors from reconstruction and display artifacts.
A regression reference establishes reproducibility. A change in physical
calibration needs independent evidence and its uncertainty.

## Adaptive rendering

Frame pressure can come from sustained simulation work, rendering, driver
waits or browser pacing. The [detail controller](../site/render-detail.js)
uses both time between frames and measured work. It adjusts the drawing
buffer, mature train texture sampling and tip subdivisions. Changing the
integration step, event rate or formation probabilities under load would
make the same shower depend on the device.

Keep solver precision and the observer profile fixed. Measure late events,
drops and rejections separately from rendering. Check [adaptation and recovery](../tools/check-render-detail.mjs)
and run [matched live comparisons](../CONTRIBUTING.md#performance-comparisons).
A frozen rendering profile isolates draw costs and cannot establish live
storm throughput.
