# Meteor Shower Simulator

The [viewer](site/app.js) runs offline with bundled assets.
See the [user guide](README.md#run).

## Before editing

**Use a named task branch for all edits, including docs, generated files and
commands that rewrite files.** Treat `main` and `master` as protected even
without server enforcement. Use protected branches and detached HEAD for
inspection only.

1. Check `git rev-parse --show-toplevel`, `git remote -v`, `git status -sb` and
   `git worktree list`. Preserve staged, unstaged and untracked work.
   Leave unrelated edits in place. Use a separate worktree if needed.
2. For new work, run `git fetch origin main` then
   `git switch --no-track -c codex/task-name origin/main` with a descriptive
   name. Use another base only by agreement. Resume only this task's
   branch after checking its diff and upstream. State checkout, branch and
   base before editing. If fetch fails or the target or base is unclear,
   stop and report why.
3. Follow the relevant routes below. Compare the guides with live code,
   callers and tests. Use the [ownership map](CONTRIBUTING.md#project-structure)
   across domains. Reproduce the issue or define a baseline and expected result.
   Record exact scenes for visual changes. Fix the cause in the owning layer.
4. Check [generated files](CONTRIBUTING.md#generated-files) before data, native,
   shader or HTML edits. Edit viewer and notice [templates](site/entry/).
   Keep experiments outside `site/`. Preserve unrelated assets and mounts.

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

Combine the applicable [checks](tools/check.py) from this root. See
[verification](CONTRIBUTING.md#verifying-the-viewer) for prerequisites and side effects.

- Preview — `python3 tools/serve.py --port 0` on loopback. Confirm the printed
  root and open its URL. After web edits run `python3 tools/package-site.py --stamp`
  and include updated tracked HTML.
- Docs only — `python3 -B tools/check_docs.py`.
- Core — `npm ci` once, then `python3 -B tools/check.py`.
- Add `--rebuild` after native changes, including headers, embedded GLSL or
  engine glue. Standalone Node tests use existing WASM.
- Add `--browser ui`, `--browser webgl` or `--browser release`, or `--browser` for all.
- Full local pass — `python3 -B tools/check.py --rebuild --browser`.

Update the owning docs. Report changes, tests, environment and gaps. Separate
emulation from device tests. For paused work, leave evidence and next steps.
Keep logs and machine paths out of project guidance.

## Pull requests

- Before committing or pushing, recheck root, remote, branch and diff. When
  authorized, push only the task branch and open a PR against its base.
  Never commit or push directly to protected branches, delete them,
  force-push or bypass review or CI.
- Only the owner merges. Require an up-to-date branch, resolved review threads
  and a passing [`check` job](.github/workflows/check.yml) for the latest PR
  revision. No second reviewer is required. Report local edits, commits,
  pushes, PR and CI status separately. Get approval before publishing or deploying.
- When asked to clean up, fetch and verify the post-merge push check on
  the exact merged commit. From clean `main`, run `git merge --ff-only origin/main`.
  Use `git branch -d` only if `main` contains the task branch tip.
  Preserve other worktrees.
