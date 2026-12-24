#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline conservation tests. Requires the same Python packages as prepare-galaxy.py."""

from pathlib import Path
import runpy

import numpy as np

model = runpy.run_path(str(Path(__file__).with_name('prepare-galaxy.py')))
grid = model['GRID']
encode = model['encode_incident']
incident = model['incident_sky']


def check_uniform():
    uniform = np.full(grid.npix, 100.)
    assert not np.any(encode(uniform))


def check_star():
    # A single V=0 star carries 2.54 µlx. Check the flux in the raw catalog
    # and after the spherical smoothing, before removing the reference.
    visual = np.zeros(grid.npix)
    solid_angle = 4 * np.pi / grid.npix
    visual[0] = model['V_ZERO'] / solid_angle
    sky = incident(visual, 0)
    assert abs(sky.sum() * solid_angle - 2.54) < 1e-10
    _, smooth = model['smooth_incident'](sky)
    assert abs(smooth.mean() * 4 * np.pi - 2.54) < 1e-7
    # Adding a constant dust background must not alter a differential map.
    dust = np.full(grid.npix, 0.25)
    assert np.array_equal(encode(sky), encode(incident(visual, dust)))
    # A spatially varying dust term contributes once, just like starlight.
    assert np.array_equal(encode(incident(visual, visual)), encode(2 * sky))


if __name__ == '__main__':
    check_uniform()
    check_star()
    print('Uniform sky, point flux and diffuse Galactic input passed')
