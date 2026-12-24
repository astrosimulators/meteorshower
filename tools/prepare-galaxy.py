#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Build integrated starlight from Gaia DR3 archive queries and Hipparcos.

Offline dependencies are NumPy, SciPy, Astropy and astropy-healpix.
Input from ESA/Gaia/DPAC and Hipparcos. See docs/galactic-light.md.
"""

import argparse
import hashlib
from pathlib import Path
import struct

import numpy as np
from astropy import units as u
from astropy_healpix import HEALPix
from scipy.interpolate import PchipInterpolator
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree

from star_catalog import catalog_rows, hipparcos, verified, HIP


SKY = Path(__file__).resolve().parents[1] / 'site/skydata'
GRID = HEALPix(nside=256, order='nested')
POINT_LIMIT = 6.5  # Same cutoff as the separately drawn point catalog.
V_ZERO, B_ZERO = 3.62708e-2, 6.13268e-2  # nW m⁻² nm⁻¹

# J2000 rotation. The viewer uses its transpose to reconstruct each ring.
ICRS_TO_GALACTIC = np.array([
    [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
    [ 0.4941094278755837, -0.4448296299600112,  0.7469822444972189],
    [-0.8676661490190047, -0.1980763734312015,  0.4559837761750669],
])


def read_queries(directory, header):
    parts = []
    for path in sorted(directory.glob('*.csv')):
        with path.open() as stream:
            if stream.readline().strip().lower() != header:
                raise ValueError(f'Unexpected Gaia columns in {path}')
            parts.append(np.loadtxt(stream, delimiter=',', ndmin=2))
    if not parts or not all(np.isfinite(part).all() for part in parts):
        raise ValueError(f'Missing or invalid Gaia measurements in {directory}')
    return np.concatenate(parts)


def gaia_flux(directory):
    """Sum apparent flux in each passband. Apply the local colour only to
    sources missing BP or RP. The query applies each measured colour first.
    """
    data = read_queries(directory, 'cell,n,gf,known,colour_sum,bf,vf')
    cell, count, g, known, colour, blue, visual = data[data[:,0].argsort()].T
    if (not np.array_equal(cell, np.arange(GRID.npix)) or count.sum() != 1811709771
            or np.any(count < 1) or np.any(known <= 0) or np.any(g < known)):
        raise ValueError('Incomplete or overlapping Gaia DR3 regions')
    c = np.clip(colour / known, -.5, 5.)
    # Gaia DR3 photometric documentation, Table 5.9. G minus Johnson V and B.
    gv = -.02704 + c*(.01424 + c*(-.2156 + c*.01426))
    gb = .01448 + c*(-.6874 + c*(-.3604 + c*(.06718 - .006061*c)))
    flux = np.column_stack((visual, blue))
    flux += (g - known)[:,None] * 10**(.4*np.column_stack((gv, gb)))
    return flux * 10**(-.4*25.6874)


def directions(ra, dec):
    lon, lat = np.deg2rad([ra, dec])
    return np.column_stack((np.cos(lon)*np.cos(lat), np.sin(lon)*np.cos(lat), np.sin(lat)))


def supplement(flux, directory, catalog):
    """Cross-match at Gaia epoch, deposit only unmatched Hipparcos sources."""
    bright = read_queries(directory, 'ra,dec,g')
    if (len(np.unique(bright, axis=0)) != 177426 or len(bright) != 177426
            or np.any(bright[:,2] >= 9)):
        raise ValueError('Expected the complete Gaia DR3 G < 9 selection')
    positions = cKDTree(directions(*bright[:,:2].T))
    rows = []
    for row in hipparcos(verified(catalog, HIP)):
        if not row['vmag'] or float(row['vmag']) >= 7:
            continue
        # For failed astrometric solutions HEASARC retains an approximate
        # position. Include them in the match, but never as precise points.
        rows.append([float(row['ra_deg'] or row['ra']), float(row['dec_deg'] or row['dec']),
                     float(row['pm_ra'] or 0), float(row['pm_dec'] or 0),
                     float(row['vmag']), float(row['bv_color'] or 0)])
    ra, dec, pra, pde, v, bv = np.array(rows).T
    dt = (2016.0 - 1991.25) / 3600000
    at_epoch = directions(ra + dt*pra/np.cos(np.deg2rad(dec)), dec + dt*pde)
    separation, _ = positions.query(at_epoch)
    missing = separation > 2*np.sin(np.deg2rad(5/3600)/2)
    # Deposit at the same catalog positions used by the point renderer.
    cells = GRID.lonlat_to_healpix(ra[missing]*u.deg, dec[missing]*u.deg)
    np.add.at(flux, cells, 10**(-.4*np.column_stack((v, v+bv))[missing]))
    print(f'Added {len(cells)} unmatched bright Hipparcos sources')


def read_starlight(directory, catalog):
    flux = gaia_flux(directory / 'cells')
    supplement(flux, directory / 'bright', catalog)
    return flux * [V_ZERO, B_ZERO] / (4*np.pi / GRID.npix)


def point_source_mask(visual, neighbors):
    # Mask cells containing independently rendered stars. Subtracting their
    # catalog magnitudes from summed flux is unreliable near cell boundaries.
    source = SKY.parents[1] / 'engine/apps/test-skydata/stars'
    groups = catalog_rows(source)
    magnitude, ra, dec = np.array([row[1:4] for group in groups for row in group]).T
    cells = GRID.lonlat_to_healpix(ra * u.rad, dec * u.rad)
    if cells[magnitude.argmin()] != visual.argmax():
        raise ValueError('Brightest star and starlight map disagree on sky coordinates')
    mask = np.zeros(GRID.npix, dtype=bool)
    mask[cells[magnitude <= POINT_LIMIT]] = True

    # Proper motion and multiple systems can leave isolated outliers. Require
    # both a high flux and a local excess to retain structure near the bulge.
    limit = V_ZERO * 10**(-0.4 * POINT_LIMIT) / (4 * np.pi / GRID.npix)
    median = np.median(visual[neighbors], axis=1)
    return mask | (visual > np.maximum(3 * median, limit + 2 * median))


class SphericalFilter:
    """A reusable low-pass filter with no longitude seam or pole singularity."""

    def __init__(self):
        cells = np.arange(GRID.npix, dtype=np.int32)
        # HEALPix marks each missing eighth neighbor as -1 and signals
        # floating-point invalid. Give that weight to the center instead.
        with np.errstate(invalid='ignore'):
            neighbors = GRID.neighbours(cells).T.astype(np.int32)
        rows, cols = np.nonzero(neighbors == -1)
        neighbors[rows, cols] = cells[rows]
        self.neighbors = neighbors
        indices = np.column_stack((cells, neighbors))
        weights = np.full(indices.shape, 1 / 12)
        weights[:, 0] = 4 / 12
        offsets = np.arange(0, indices.size + 1, indices.shape[1])
        self.kernel = csr_matrix((weights.ravel(), indices.ravel(), offsets),
                                 shape=(GRID.npix, GRID.npix))
        self.kernel.sum_duplicates()

    def mean(self, field, passes):
        for _ in range(passes):
            field = self.kernel @ field
        return field

    def recover_lanes(self, field, stellar, background):
        # Compare two smoothed scales. Applying this to individual cells would
        # interpret catalog shot noise as fine structure in the dark lanes.
        guide = self.mean(stellar, 2)
        change = np.abs(guide[self.neighbors] - guide[:, None]).mean(axis=1)
        slope = self.mean(change / (guide + 0.5), 3)
        support = smoothstep(0.034, 0.080, slope) * smoothstep(0.70, 1.45, background)
        deficit = np.maximum(background - guide, 0)

        # Only deepen the dark side. Bound it by the minimum two cells away
        # and smoothly limit the correction to 28% of the stellar component.
        lower = np.minimum(field, field[self.neighbors].min(axis=1))
        floor = np.minimum(lower, lower[self.neighbors].min(axis=1))
        limit = np.minimum(0.28 * field, field - floor)
        return field - support * limit * np.tanh(1.12 * deficit / np.maximum(limit, 1e-9))


def smoothstep(low, high, value):
    x = np.clip((value - low) / (high - low), 0, 1)
    return x * x * (3 - 2 * x)


def fit_field(starlight):
    sky = SphericalFilter()
    masked = point_source_mask(starlight[:, 0], sky.neighbors)
    # This mask belongs only to the resolved display and its diffuse dust proxy.
    starlight = starlight.copy()
    starlight[masked] = 0

    def normalized(field, passes):
        # Smooth the weights alongside the signal to interpolate masked cells.
        sums = sky.mean(np.column_stack((field, ~masked)), passes)
        return sums[:, :-1] / sums[:, -1:]

    # Distribute the brightest unresolved stars over a wider area to avoid
    # hot spots, while retaining the finer structure of the faint population.
    local = normalized(starlight, 5)
    weight = np.minimum(1, (1.7 * local[:, :1] + 0.30) / np.maximum(starlight[:, :1], 1e-8))
    stellar = normalized(starlight * weight, 2) + normalized(starlight * (1 - weight), 34)
    broad = sky.mean(stellar, 24)
    background = broad[:, 0]
    detail = smoothstep(0.45, 2.20, background)
    visual = detail * stellar[:, 0] + (1 - detail) * background
    visual = sky.recover_lanes(visual, stellar[:, 0], background)
    color = -2.5 * np.log10(broad[:, 1] / background * (V_ZERO / B_ZERO))

    # Approximate diffuse Galactic light in V using the blue-band trend
    # from Toller in Leinert et al. (1998), Table 39. Keep it broad and
    # separate from the edge adjustment. Dust extinction is in the catalog.
    xyz = np.stack(GRID.healpix_to_xyz(np.arange(GRID.npix)), axis=1)
    latitude = np.abs(np.rad2deg(np.arcsin(xyz @ ICRS_TO_GALACTIC[2])))
    scattered = PchipInterpolator([0, 10, 30, 60, 90], [0.25, 0.32, 0.18, 0.12, 0.12])
    return visual, color, scattered(latitude) * background


def incident_sky(catalog_v, dust):
    """All catalog stars once, plus one dust term, in V-equivalent µcd/m²."""
    # The sum includes point sources already. Never add the rendered point list,
    # reconstructed masked cells or the display's lane contrast to this branch.
    return (catalog_v + dust) * (2.54 / V_ZERO)  # SKY_V_ZERO_LUX in µlx


def smooth_incident(field):
    """Match the angular bandwidth of the scattering and cosine integrals."""
    grid = HEALPix(nside=32, order='nested')
    # Nested HEALPix children have equal solid angles.
    reduced = field.reshape(grid.npix, -1).mean(axis=1)
    vectors = np.stack(grid.healpix_to_xyz(np.arange(grid.npix)), axis=1)
    tree = cKDTree(vectors)
    sigma = np.deg2rad(4)
    kernel = tree.sparse_distance_matrix(tree, 4*sigma, output_type='coo_matrix').tocsr()
    kernel.data = np.exp(-0.5 * (kernel.data / sigma)**2)
    # Symmetric normalization preserves both a uniform sky and the integrated
    # flux of a single star, including near the HEALPix polar transitions.
    scale = np.ones(grid.npix)
    for _ in range(28):
        scale = np.sqrt(scale / (kernel @ scale))
    result = scale * (kernel @ (scale * reduced))
    if not np.allclose(scale * (kernel @ scale), 1, rtol=0, atol=1e-7):
        raise ValueError('Incident smoothing did not conserve flux')
    return grid, result


def encode_incident(field, side=32):
    """Overlapping cube edges in ICRS. Store changes from the isotropic reference."""
    grid, smooth = smooth_incident(field)
    axis = np.linspace(-1, 1, side + 1)
    x, y = np.meshgrid(axis, axis)
    face = np.stack((np.ones_like(x), x, y), axis=-1)
    xyz = np.stack([np.roll(face * [sign, 1, 1], i, axis=-1)
                    for i in range(3) for sign in (1, -1)])
    # Evaluate the same side of exact HEALPix boundaries for shared edges.
    lon = np.arctan2(xyz[..., 1], xyz[..., 0]) + 1e-10
    lat = np.arcsin(xyz[..., 2] / np.linalg.norm(xyz, axis=-1))
    # Avoid the longitude singularity at exactly ±90° (offset ≤ 0.21 arcsec).
    lat = np.clip(lat + 1e-10, -np.pi/2 + 1e-6, np.pi/2 - 1e-6)
    cube = grid.interpolate_bilinear_lonlat(np.mod(lon, 2*np.pi)*u.rad, lat*u.rad, smooth - field.mean())
    # Remove the small DC error of resampling. Integrate the bilinear cube
    # with solid-angle weights, independently of its nonuniform node density.
    nodes, weights = np.polynomial.legendre.leggauss(3)
    area = np.zeros_like(x)
    for u0, wu in zip((nodes + 1)/2, weights):
        for v0, wv in zip((nodes + 1)/2, weights):
            r2 = 1 + (axis[:-1] + 2*u0/side)**2 + (axis[:-1, None] + 2*v0/side)**2
            for i, a in enumerate((1-u0, u0)):
                for j, b in enumerate((1-v0, v0)):
                    area[j:j+side, i:i+side] += wu * wv * a * b * r2**-1.5
    cube -= np.average(cube.mean(axis=0), weights=area)
    values = np.rint(cube * 64)
    if not np.all(np.abs(values) <= 32767):
        raise ValueError('Invalid or out-of-range incident light')
    return values.astype(np.int16)


def galactic_rings():
    """Increase angular sampling near the plane. Each pole has a single vertex."""
    # End latitude, approximate latitude step (degrees), samples around a ring.
    bands = [
        (5, 0.25, 1280), (10, 0.375, 960), (16, 0.55, 640), (23, 0.78, 432),
        (34, 1, 320), (48, 1.375, 192), (62, 1.65, 128), (74, 1.85, 80),
        (82, 2, 48), (86, 2, 24), (88, 2, 12), (90, 2, 1),
    ]
    north = [(0, bands[0][2])]
    for end, step, count in bands:
        start = north[-1][0]
        latitudes = np.linspace(start, end, round((end - start) / step) + 1)
        north.extend((lat, count) for lat in latitudes[1:])
    return [(-lat, count) for lat, count in reversed(north[1:])] + north


def encode_mesh(visual, color):
    rings = galactic_rings()
    latitudes, counts = zip(*rings)
    lat = np.deg2rad(np.repeat(latitudes, counts))
    lon = np.concatenate([np.arange(n) * (2 * np.pi / n) for n in counts])
    xyz = np.column_stack((np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)))
    x, y, z = (xyz @ ICRS_TO_GALACTIC).T
    ra = np.mod(np.arctan2(y, x), 2 * np.pi) * u.rad
    dec = np.arcsin(z) * u.rad
    flux = GRID.interpolate_bilinear_lonlat(ra, dec, visual)
    bv = GRID.interpolate_bilinear_lonlat(ra, dec, color)

    # MWY1 stores the ring geometry, then unsigned fixed-point V and B−V.
    values = np.round(flux * 2048)
    if not np.all((values > 0) & (values <= 65535)) or not np.isfinite(bv).all():
        raise ValueError('Invalid or out-of-range Milky Way samples')
    data = bytearray(struct.pack('<4sII', b'MWY1', len(rings), len(flux)))
    for latitude, count in rings:
        data.extend(struct.pack('<fI', latitude, count))
    data.extend(values.astype('<u2').tobytes())
    data.extend(np.clip(np.round(bv * 128), 0, 255).astype('u1').tobytes())
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('gaia', type=Path, help='Directory with cells/ and bright/ query results')
    parser.add_argument('hipparcos', type=Path, help='HEASARC Hipparcos TDAT gzip')
    parser.add_argument('--output', type=Path, default=SKY / 'galaxy.bin',
                        help='Destination file (default site/skydata/galaxy.bin)')
    parser.add_argument('--incident', type=Path,
                        default=SKY / 'galactic-light.bin')
    args = parser.parse_args()
    catalog = read_starlight(args.gaia, args.hipparcos)
    visual, color, dust = fit_field(catalog)
    data = encode_mesh(visual + dust, color)
    sky = incident_sky(catalog[:, 0], dust)
    cube = encode_incident(sky)
    args.incident.write_bytes(cube.astype('<i2').tobytes())
    print(f'{args.incident} ({cube.nbytes:,} bytes), mean {sky.mean():.6f} µcd/m²')
    args.output.write_bytes(data)
    print(f'{args.output} ({len(data):,} bytes) SHA-256 {hashlib.sha256(data).hexdigest()}')


if __name__ == '__main__':
    main()
