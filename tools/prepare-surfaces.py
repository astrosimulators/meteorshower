#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Build terrain profiles and low-frequency materials from the HEALPix photos.

Only the installed tiles are inputs. The masks serve both the night and
day renderers. Each panorama owns its coverage and material data. Requires
NumPy, SciPy, dwebp and cwebp. See docs/daylight-surfaces.md.
"""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
import runpy

import numpy as np
from scipy.optimize import minimize
from scipy.ndimage import gaussian_filter, distance_transform_edt

ROOT = Path(__file__).resolve().parents[1] / 'site/skydata/landscapes'
FACES = runpy.run_path(str(Path(__file__).with_name('prepare-landscape.py')))['FACES']
SIDE = 128
# Reference diffuse reflectance, effective background range in km and
# sea-surface camera height in km (zero for inland scenes). Art estimates.
SITES = {
    'guereins': (.18, 12., 0),
    'high-tatras': (.17, 12., 0),
    'atlantic-cliffs': (.19, 18., .035),
}


def decode(path):
    p = run(['dwebp', '-quiet', str(path), '-pam', '-o', '-'], capture_output=True, check=True)
    header, data = p.stdout.split(b'ENDHDR\n')
    assert b'WIDTH 512' in header and b'HEIGHT 512' in header
    rgb = np.frombuffer(data, np.uint8).reshape(512, 512, 4).astype('f') / 255.
    return rgb[..., :3], rgb[..., 3]


def altitude(face):
    # Same axes and polar convention as prepare-landscape.py.
    t = (np.arange(512) + .5) / 512
    y = FACES[face][1] + t[:, None] + t[None, :]
    return np.where(abs(y) <= 1, y * (2/3), np.sign(y) * (1 - (2-abs(y))**2 / 3))


def mean(values, coverage, sigma):
    return gaussian_filter(coverage * values, sigma) / np.maximum(gaussian_filter(coverage, sigma), 1e-6)


def smooth(x):
    t = np.clip(x, 0., 1.)
    return t*t*(3-2*t)


def material(rgb, alpha, up, site, reference):
    reflectance, background, sea = site
    energy = np.where(rgb <= .04045, rgb/12.92, ((rgb+.055)/1.055)**2.4)
    y = energy @ [.2126, .7152, .0722]
    # Remove a fraction of the low-frequency exposure baked into the
    # photo. Anchor the scale on the foreground rather than bright sky edges.
    base = mean(y, alpha, 14)
    gain = reflectance / reference * (reference / np.maximum(.03, base))**.18
    # Separate evidence of a far ridge from its apparent elevation. In
    # particular, mountains can be below the local horizontal in the plate.
    # Low terrain with a cool veil may be much farther than a nearby tree.
    r, g, b = np.moveaxis(rgb, -1, 0)
    cyan = np.minimum(g, b) - r
    blue = smooth((b - r + .01) / .105) * smooth((cyan + .02) / .065)
    cool = mean(blue, alpha, 2.5)
    ridge = smooth((up + .095) / .04) * smooth((cool - .01) / .30)

    # Range on a meadow tends to eye height / depression sine. High
    # silhouettes with weak colour (including snow) can also be remote.
    km = np.minimum(.2, .00165 / np.maximum(.0001, -up))
    water = np.zeros_like(y)
    if sea:
        # Keep the sea below the photographic horizon. A remote ridge
        # can have the same colour as the water directly underneath it.
        wet = mean(smooth((cyan - .018) / .10), alpha, 3.)
        water = smooth((wet - .025) / .30)
        # Let the fragment shader place the coastline precisely between
        # land and sea. Only the path length needs this approximation.
        land = smooth((up + .004) / .009)
        ridge = land * np.maximum(ridge, water)
        horizon = np.sqrt(2 * 6371 * sea)
        d = np.maximum(0., -up) * 6371
        sea_range = horizon**2 / (horizon + d + np.sqrt(d*(2*horizon+d)))
        km += water * (sea_range - km)
    else:
        high = smooth((up + .012) / .090)
        neutral = mean(smooth((b - r + .07) / .09), alpha, 3)
        km += high * neutral * (background - km)
    km += ridge * (background - km)
    # Keep the field continuous through partly covered silhouette cells.
    visible = alpha > .6
    if not visible.any():
        return np.zeros((SIDE, SIDE, 4), np.uint8)
    fill = distance_transform_edt(~visible, return_distances=False, return_indices=True)
    planes = np.stack([np.sqrt(np.clip(gain/4,0,1)), np.sqrt(km/32), water, ridge], axis=-1)
    field = planes[tuple(fill)].reshape(SIDE,4,SIDE,4,4).mean((1,3))
    return np.rint(np.clip(field,0,1)*255).astype('uint8')


def stitch(tiles):
    """Share the boundary texels sampled by the clamped face coordinates.

    All photographed ridges fall in the equatorial belt of the projection.
    Its neighbours use parallel axes. Pair opposite edges in two sweeps so
    each four-way junction also shares the same corner sample.
    """
    lookup = {face: i for i, face in enumerate(FACES)}
    for axis, delta in ((1, -1), (0, 1)):
        for i, (x, y) in enumerate(FACES):
            neighbor = lookup.get(((x + delta) % 8, y + 1))
            if neighbor is None:
                continue
            a = tiles[i].swapaxes(0, axis)[-1]
            b = tiles[neighbor].swapaxes(0, axis)[0]
            shared = (a.astype(np.uint16) + b + 1) // 2
            a[:] = b[:] = shared


def skyline(tiles):
    """Fit the lowest exposed sky in each direction in source texel units.

    The equatorial HEALPix diagonals have 4096 distinct azimuths. Each
    step in x+y is 1/768 in sine altitude. Opposite face edges share bins.
    A cyclic piecewise linear envelope keeps relief within each interval.
    """
    count = 128
    depth = np.zeros(4096)
    for (east, up), (_, alpha) in zip(FACES, tiles):
        row, col = np.where(alpha < .5)
        z = up * 512 + row + col + 1
        if np.any(z < -512):
            raise ValueError('Sky mask extends outside the equatorial belt')
        index = -(east * 512 + row - col) % len(depth)
        np.maximum.at(depth, index, -z)

    sky = np.flatnonzero(depth)
    if not len(sky):
        return None
    # Bilinear sampling extends one texel from a texel center in each
    # axis. Along the steepest downward diagonal x+y falls by two.
    # Keep this whole footprint above the solid limb, including at zoom.
    limit = depth[sky] + 2
    step = len(depth) // count
    left, offset = np.divmod(sky, step)
    samples = np.zeros((len(sky), count))
    samples[np.arange(len(sky)), left] = 1 - offset / step
    samples[np.arange(len(sky)), (left + 1) % count] = offset / step

    # Minimize lift and curvature subject to covering every sampled gap.
    eye = np.eye(count)
    curvature = np.roll(eye, 1, 0) + np.roll(eye, -1, 0) - 2 * eye
    cost = eye + 4 * curvature.T @ curvature
    scale = limit.max()
    result = minimize(lambda x: x @ cost @ x, np.ones(count),
                      jac=lambda x: 2 * cost @ x, method='SLSQP', bounds=[(0, None)] * count,
                      constraints={'type': 'ineq', 'fun': lambda x: samples @ x - limit / scale,
                                   'jac': lambda x: samples})
    # Quarter-texel resolution. Verify after quantization.
    # Round up only where a sky texel constrains the fit. Away from
    # exposed gaps a tiny numerical tail must not offset the whole tile.
    constrained = np.any(samples > 0, axis=0)
    units = np.round(result.x * scale * 4, 5)
    profile = np.where(constrained, np.ceil(units), np.rint(units)).astype(int)
    if not result.success or profile.max() > 255 or np.min(samples @ profile / 4 - limit) < -1e-5:
        raise ValueError('Invalid skyline fit: ' + result.message)
    return profile


def write_coverage(root, tiles):
    # A clockwise depression profile (quarter texels), then exact changes
    # in coverage in face/row/column order, including gaps through foliage.
    profile = skyline(tiles)
    heights = b'' if profile is None else profile.astype('u1').tobytes()
    covered = np.stack([a >= .5 for _, a in tiles]).ravel()
    cuts = np.flatnonzero(np.diff(covered, prepend=False)).astype('<u4')
    header = b'TRN1' + len(heights).to_bytes(4, 'little') + len(cuts).to_bytes(4, 'little')
    (root / 'coverage.bin').write_bytes(header + heights + cuts.tobytes())


def build(name, site):
    root = ROOT / name
    tiles = [decode(root / f'Norder0/Dir0/Npix{i}.webp') for i in range(12)]
    # Foreground calibration excludes the water, alpha edges and highlights.
    samples = []
    for i,(rgb,a) in enumerate(tiles):
        g = (altitude(i) < -.18) & (a>.99)
        if site[2]:
            g &= rgb[...,0] >= rgb[...,2]
        samples.append((rgb[g] @ [.2126,.7152,.0722]))
    ref = ((np.median(np.concatenate(samples))+.055)/1.055)**2.4
    fields = [material(rgb, a, altitude(face), site, ref)
              for face, (rgb, a) in enumerate(tiles)]
    stitch(fields)
    atlas = np.zeros((SIDE*4, SIDE*4, 4), np.uint8)
    for face, field in enumerate(fields):
        y, x = divmod(face, 4)
        atlas[y*SIDE:(y+1)*SIDE, x*SIDE:(x+1)*SIDE] = field
    with TemporaryDirectory() as tmp:
        src = Path(tmp) / 'surface.pam'
        size = SIDE * 4
        header = (f'P7\nWIDTH {size}\nHEIGHT {size}\nDEPTH 4\nMAXVAL 255\n'
                  'TUPLTYPE RGB_ALPHA\nENDHDR\n')
        src.write_bytes(header.encode() + atlas.tobytes())
        out = root / 'surface.webp'
        # Independent channels. Preserve RGB values even when A is zero.
        run(['cwebp', '-quiet', '-lossless', '-exact', '-m', '6',
             str(src), '-o', str(out)], check=True)
        rgb, alpha = decode(out)
        assert np.array_equal(np.rint(np.dstack((rgb, alpha))*255), atlas)
        print(name, 'reference', round(ref,3), 'bytes', out.stat().st_size)
    write_coverage(root, tiles)


if __name__ == '__main__':
    for key, profile in SITES.items():
        build(key, profile)
