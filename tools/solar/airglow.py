# SPDX-License-Identifier: AGPL-3.0-only
"""Generate the clear night profile from PALACE v1.0. See docs/airglow.md."""
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import zipfile

from astropy.io import fits
import numpy as np
from scipy.interpolate import PchipInterpolator

from horizon import EYE, SKY_STEPS, slopes
from pack import SITES
from spectrum import color_matching, observer_and_ozone, optical_depth

# Baseline non-zodiacal zenith luminance in microcd/m² and empirical CIE xy.
# This fixes the *reference* remainder once, independent of any emission changes.
ZENITH = 199.36
RESIDUAL_XY = (.365, .370)
SAMPLES = 129
SCALE = 64


def spectra(path):
    """Yield each line or continuum group in Rayleighs per spectral sample."""
    if hashlib.sha256(path.read_bytes()).hexdigest() != 'a42577ffee8f76d9ac3765a9a2811d766c30158cf74c0a364ebf7a726dd9a0dc':
        raise ValueError('Expected PALACE v1.0 (doi:10.5281/zenodo.14064023)')
    with zipfile.ZipFile(path) as archive:
        def table(name):
            data = archive.read('PALACE/src/palace/data/palace_' + name + '.fits')
            return fits.open(io.BytesIO(data))[1]

        var = table('var')
        cells = var.data[var.data['wbin'] > 0]
        weights = cells['wbin'].astype(float)
        weights /= weights.sum()

        def mean(group):
            # Annual night mean at 100 solar flux units. Keep the time and
            # season weights paired with the corresponding emission response.
            flux = 100 - var.header['SRF0']
            level = cells['rI_' + group].astype(float)
            slope = cells['SCE_' + group].astype(float) * .01
            return weights @ np.maximum(0, level * (1 + slope * flux))

        for name in ('lines', 'cont'):
            hdu = table(name)
            t = hdu.data
            # PALACE vacuum micrometres to standard air nanometres.
            wave = t['lam'].astype(float)
            f = 1 / wave**2
            nm = wave * 1000 / (1 + 1e-8 * (8342.13 + 2406030 / (130-f) + 15997 / (38.9-f)))
            vis = (nm >= 380) & (nm < 780)
            pwv = 2.5 / hdu.header['PWV0']
            trans = t['trans'].astype(float)**(1 + (pwv - 1) * t['fH2O'])
            if name == 'lines':
                groups = t['varID'].astype(str)
                for key in np.unique(groups[vis]):
                    mask = vis & (groups == key)
                    shell = float(t['hlayer'][mask][0])
                    yield shell, nm[mask], trans[mask], mean(key) * t['I'][mask].astype(float)
            else:
                step = np.median(np.diff(wave)) * 1000
                for j in '123':
                    level = mean(hdu.header['VARID' + j])
                    photons = t['fcont' + j][vis].astype(float) * step
                    yield hdu.header['HLAYER' + j], nm[vis], trans[vis], level * photons


def bands(folder, path):
    """Bin by shell, wavelength and opacity. Preserve integrated XYZ within each bin."""
    cie, ozone = observer_and_ozone(folder)
    for shell, nm, trans, photons in spectra(path):
        # 1 Rayleigh = 10^10/(4 pi) photons m^-2 s^-1 sr^-1.
        power = photons * (1e16 / (4*np.pi)) * (6.62607015e-34 * 299792458 / (nm*1e-9))
        xyz = 683 * power[:, None] * color_matching(nm, cie)
        # Use the shared ozone column once. Retain strong telluric absorption
        # in excess of it in separate bins within each 5 nm interval.
        depth = optical_depth(nm, ozone)
        other = np.maximum(-np.log(np.clip(trans, 1e-20, 1)) - depth[:, 2], 0)
        depth = np.column_stack([depth, other])
        bins = np.floor((nm-380)/5).astype(int)*32
        bins += np.searchsorted([.001, .003, .01, .03, .10, .3, 1, 3, 10, 30], other)
        for i in np.unique(bins):
            mask = bins == i
            weight = xyz[mask].sum(axis=1)
            if weight.sum() > 1e-10:
                yield [shell, *np.average(depth[mask], axis=0, weights=weight)], xyz[mask].sum(axis=0)


def radiance(folder, path, solver, mu):
    queries = []
    for site in SITES:
        h = max(EYE, site)
        queries.extend((h, z) for z in mu)
        # Row zero is shared by the upper and lower hemispheres.
        queries.extend((h, -z) for z in list(slopes(h))[1:])
    optical, emission = zip(*bands(folder, path))
    stream = io.StringIO()
    print(len(queries), file=stream)
    for rows in [queries, optical]:
        np.savetxt(stream, rows, fmt='%.13g')
    output = subprocess.check_output([solver], input=stream.getvalue(), text=True)
    transfer = np.loadtxt(io.StringIO(output))
    return (transfer.T @ emission).reshape(len(SITES), -1, 3)


def reference_background(mu):
    # The renderer's empirical dark-sky profile, used only to calibrate
    # the unknown remainder. The transported emission never passes through
    # this extinction law. Freeze these coefficients with the reference.
    h = np.array(SITES)[:, None]
    extinction = .1066*np.exp(-h/8.2) + .015*np.exp(-h/1.5) + .030285986808183
    column = 1 / np.sqrt(.04 + .96*mu**2)
    return ZENITH * column * 10**(-.4 * extinction * (column - 1))


def pack(folder, path, solver):
    mu = np.sin(np.deg2rad(np.arange(0, 90.01, .25)))
    field = radiance(folder, path, solver, mu)
    light, lower = field[:, :len(mu)], field[:, len(mu):]
    background = reference_background(mu)
    knots = np.linspace(0, 1, SAMPLES)
    if not (np.isfinite(light).all() and np.all(light > 0) and np.all(background > light[:, :, 1])):
        raise ValueError('Invalid airglow or negative residual')
    # Match the encoded sum exactly while retaining airglow separately.
    xyz = np.rint(PchipInterpolator(mu, light, axis=1)(knots)*SCALE)
    total = np.rint(PchipInterpolator(mu, background, axis=1)(knots)*SCALE)
    # Below horizontal the display reference holds its horizon Y.
    # Preserve the distinct shell and path signals on the two branches.
    xyz = np.concatenate((xyz, np.rint(lower*SCALE)), axis=1)
    total = np.concatenate((total, np.repeat(total[:, :1], lower.shape[1], axis=1)), axis=1)
    packed = np.dstack([xyz, total - xyz[:, :, 1]])
    if not np.all((packed >= 0) & (packed <= 65535)):
        raise ValueError('Out of range airglow')
    print('// Generated by tools/solar/airglow.py. See docs/airglow.md.')
    print('// Adapted from Noll et al. PALACE v1.0, doi:10.5281/zenodo.14064023, CC BY 4.0.')
    print('static const float site_km[] = {' + ', '.join(map(str, SITES)) + '};')
    print(f'static const double unit = 1e-6 / {SCALE};')
    x, y = RESIDUAL_XY
    print('static const double residual_xyz[] = {' + f'{x/y:.12g}, 1, {(1-x-y)/y:.12g}' + '};')
    print(f'enum {{ TANGENT = {SKY_STEPS} }};')
    print(f'static const uint16_t reference[][{packed.shape[1]}][4] = {{')
    for row in packed:
        print('    {')
        for j in range(0, len(row), 4):
            print('        ' + ''.join('{%d,%d,%d,%d},' % tuple(v) for v in row[j:j+4]))
        print('    },')
    print('};')


if __name__ == '__main__':
    pack(*map(Path, sys.argv[1:]))
