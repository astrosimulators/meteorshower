Stellarium Web Engine
=====================

About
-----

Stellarium Web Engine is a JavaScript planetarium renderer using
WebGL that can be embedded into a website.

Simulator scope
---------------

This fork powers Meteor Shower Simulator. It renders the atmosphere, terrain,
bright stars, Milky Way, Sun, Moon, planets and constellation guides.
The [fork notes](FORK.md) describe the retained modules and data sources.

Build the javascript version
----------------------------

With the Emscripten SDK active, run `python3 tools/build-engine.py` from
the simulator root. It generates the engine files in `site/vendor`.
See [the fork notes](FORK.md) for the engine changes and asset sources.


Contributing
------------

For simulator changes, follow the [project guide](../CONTRIBUTING.md).
Contributions to the separate upstream project are subject to the upstream
[Stellarium Web Contributor License Agreement (CLA)](https://github.com/Stellarium/stellarium-web-engine/blob/e7ed3c82f3deefc22fc9ad830c0b03f18cfb7c10/doc/cla/sign-cla.md).
