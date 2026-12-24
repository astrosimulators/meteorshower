# Meteor Shower Simulator

Start in the folder containing this file, [the viewer](site/app.js) and
[the checks](tools/check.py). The app runs offline from bundled assets.
Use the [user guide](README.md#run) for intended behavior.

## Before editing

1. In Git, check `git status -sb` and `git rev-parse --show-toplevel`. Match
   that root to the preview startup message. Use `--port 0` for an isolated
   preview. Preserve unrelated edits, generated assets and comparison mounts.
2. Pick the relevant row below. Read its guide and inspect the implementation,
   callers and tests. Use the [ownership map](CONTRIBUTING.md#project-structure)
   for changes crossing domains. When notes conflict, check the current
   implementation and tests against the documented intent.
3. Reproduce the issue or define the expected result and baseline. Record the
   exact scene for visual changes. Address the cause in the owning layer.
4. Check [generated files](CONTRIBUTING.md#generated-files) before editing data,
   native code, shaders or HTML. The viewer and notices pages are generated. Edit
   [the templates](site/entry/). Keep experiments outside site/.

## Task routes

| Task | Start here | Read for constraints | Checks |
| --- | --- | --- | --- |
| Startup, recovery, gestures | [First paint](site/entry/startup.js), [touch](site/entry/gestures.js), [lifecycle](site/ui/viewer-lifecycle.js) | [Interface](CONTRIBUTING.md#interface-and-layout) | UI, release |
| Dialogs, layout, translation | [Dialogs](site/ui/dialogs.js), [viewport](site/ui/dialog-viewport.js), [tokens](site/styles/base.css), [static text](site/entry/index.html), [dynamic text](site/ui/) | [Interface and translation](CONTRIBUTING.md#interface-and-layout) | UI, release |
| Locations, night chart, time | [Shared controls](site/ui/observing-controls.js), [session](site/viewer-session.js), [planner](site/sky/observing-planner.js), [map](site/ui/peak-map.js), [timeline](site/ui/night-timeline.js) | [Site and time policy](docs/decisions.md#observing-time-and-place), [session](CONTRIBUTING.md#session-controls-and-shared-links) | Core, UI |
| Sharing, saved views, custom radiant | [Session](site/viewer-session.js), [codec](site/ui/view-link.js), [picker](site/ui/radiant-picker.js) | [View state](CONTRIBUTING.md#session-controls-and-shared-links) | UI |
| Zoom, field of view | [Bounds](site/view-settings.js), [inputs](engine/src/navigation.c), [links](site/ui/view-link.js) | [Camera](engine/FORK.md#camera), [population](docs/decisions.md#population-and-field-of-view) | UI |
| Annual peaks, historical showers, forecasts | [Presets](site/showers/presets.js), [annual generator](tools/annual-peaks.c), [annual trends](site/showers/annual-trends.js), [annual records](site/showers/annual-records.js), [storm records](site/showers/storm-records.js), [profile](site/showers/activity-profile.js), [state](site/showers/shower-state.js) | [Shower evidence](docs/shower-audit.md) | Core, UI |
| Arrival rate, sampling, flight physics | [Sampling](site/meteor/meteor-sampling.js), [mass fit](site/meteor/meteor-ablation.js), [solver](physics/flight.c) | [Flight](docs/physics-audit.md#what-changes-a-meteor), [population](docs/decisions.md#population-and-field-of-view) | Core |
| Head color, afterglows, trains | [Spectrum](site/meteor/meteor-spectrum.js), [source](site/meteor/train-source.js), [persistence](site/meteor/train-persistence.js) | [Emission](CONTRIBUTING.md#from-atmospheric-entry-to-light-emission), [observables](docs/decisions.md#flight-and-afterglow) | Core, WebGL, UI |
| Sky, light pollution, twilight, extinction | [Sky sources](engine/src/sky_sources.c), [scattering](engine/src/scattering.c), [direct paths](site/sky/extinction.js) | [Baseline and model notes](docs/atmosphere-baseline.md), [fork](engine/FORK.md#light-and-visibility) | WebGL, UI |
| Visibility, glare, exposure, display | [Observer](site/sky/appearance.js), [contrast](engine/src/visibility.c), [compositor](site/sky/scene-display.js) | [Observer pipeline](docs/observer-pipeline.md), [frame order](engine/FORK.md#frame-and-color-pipeline) | WebGL, UI |
| Panoramas, horizons, switching | [Loader](site/sky/panoramas.js), [terrain](engine/src/terrain.c) | [Residency](CONTRIBUTING.md#panorama-loading), [coverage](docs/daylight-surfaces.md) | UI, WebGL, release |
| Performance, workers, GPU caches | [Frame](site/viewer-frame.js), [queue](site/meteor/flight-queue.js), [detail](site/render-detail.js) | [Budget](docs/decisions.md#adaptive-rendering), [measurements](CONTRIBUTING.md#performance-comparisons) | Core, browser, matched benchmarks |
| Catalogs, assets, credits | [Sky preparation](tools/prepare-sky.py), [Galaxy](tools/prepare-galaxy.py), [notices](site/entry/notices.html) | [Inventory](ASSETS.md), [generators](CONTRIBUTING.md#generated-files) | Core, release, relevant generator checks |
| Build, verification, release | [Native build](tools/build-engine.py), [packager](tools/package-site.py), [runner](tools/check.py) | [Deployment](CONTRIBUTING.md#static-deployment) | Core, release |
| Guidance and decisions | [Documentation check](tools/check_docs.py) | [Documentation ownership](CONTRIBUTING.md#documentation-ownership) | Docs |

## Shared constraints

- Keep UI dependencies in the UI and [app wiring](site/app.js). Use the session
  for changes to the observation and the frame for rendering and scheduling.
- Follow the [scientific decisions](docs/decisions.md). Trace source and
  transport, observer response, then projection and display. Keep display
  exposure out of physical illumination and the rate estimate.
- Preserve English and Simplified Chinese behavior. Check both orientations,
  keyboard and touch, including a first gesture before touching the sky.
- Keep notices with their assets. A local package check does not clear open
  [provenance questions](ASSETS.md) or authorize publication.

## Verification and handoff

Run commands from this root. See [verification](CONTRIBUTING.md#verifying-the-viewer)
for prerequisites, side effects and manual acceptance. Combine the applicable checks.

- Preview — `python3 tools/serve.py --port 0` on loopback. Open the printed URL.
  After web edits run `python3 tools/package-site.py --stamp` and include the
  updated tracked HTML. Packaging and core checks validate the import graph.
- Docs only — `python3 -B tools/check_docs.py`.
- Core — `npm ci` once, then `python3 -B tools/check.py`.
- For every route, add `--rebuild` after changing native inputs, including headers,
  embedded GLSL or engine glue. Standalone Node tests use the existing WASM.
- UI, WebGL or release — add `--browser ui`, `--browser webgl` or
  `--browser release`. Use `--browser` for all three.
- Full local pass — `python3 -B tools/check.py --rebuild --browser`.

Update the owning document when behavior, data assumptions, commands or
responsibilities change. Report what changed, checks run, environment and
unverified cases. Separate emulation from physical-device measurements.
If work pauses, leave the next action, evidence and remaining uncertainties
with the task. Keep temporary logs and machine paths out of enduring guidance.
