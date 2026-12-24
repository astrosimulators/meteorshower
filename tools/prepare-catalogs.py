#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Create the two editable sky packs from pinned inputs. See ASSETS.md."""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
import struct

from astropy import units as u
from astropy_healpix import HEALPix

from star_catalog import StarTile, hipparcos, verified, HIP

ROOT = Path(__file__).resolve().parents[1] / 'engine/apps/test-skydata'
MODERN = '0b6623b2442281985720a672b18dfd6990f97ca8779b24affefc69c293263c4e'
FIELDS = (('hip', 0), ('hd', 0), ('vmag', 3 << 16), ('ra', 1 << 16),
          ('de', 1 << 16), ('plx', (1 << 16) + 7), ('pra', 6 << 16),
          ('pde', 6 << 16), ('bv', 0))


def stars(data):
    required = ('hip_number', 'hd_id', 'vmag', 'ra_deg', 'dec_deg', 'parallax')
    for row in hipparcos(data):
        if all(row[k] for k in required) and float(row['vmag']) <= 7:
            yield (int(row['hip_number']), int(row['hd_id']), float(row['vmag']),
                   math.radians(float(row['ra_deg'])), math.radians(float(row['dec_deg'])),
                   float(row['parallax']) / 1000, 0., 0., float(row['bv_color'] or 0))


def tiles(data):
    # Assign with full precision. The first 1024 brightest stars per face
    # use the root tile. Break magnitude ties by HD, then HIP.
    rows = list(stars(data))
    pixels = HEALPix(nside=2, order='nested').lonlat_to_healpix(
        [r[3] for r in rows] * u.rad, [r[4] for r in rows] * u.rad)
    groups = defaultdict(list)
    for row, pixel in sorted(zip(rows, pixels), key=lambda item: (item[0][2], item[0][1], item[0][0])):
        root = (0, pixel // 4)
        groups[root if len(groups[root]) < 1024 else (1, pixel)].append(row)
    for (order, pix), group in sorted(groups.items()):
        children = sum(1 << i for i in range(4) if (order + 1, pix * 4 + i) in groups)
        yield Path(f'Norder{order}/Dir0/Npix{pix}.eph'), encode(order, pix, children, sorted(group))


def encode(order, pix, children, rows):
    # EPHE v2 with shuffled, numeric STAR v3 rows. Keep the viewer's
    # established binary32 precision for V, astrometry and parallax.
    metadata = json.dumps({'children_mask': children}).encode()
    prefix = struct.pack('<4sI4sI', b'EPHE', 2, b'JSON', len(metadata)) + metadata + bytes(4) + b'STAR'
    uniq = (4 << (2 * order)) + pix
    stride = 4 * len(FIELDS)
    body = bytearray()
    for row in rows:
        record = bytearray(struct.pack('<ii7f', *row))
        for offset, count in ((8, 2), (12, 1), (16, 1), (20, 2)):
            record[offset:offset + count] = bytes(count)
        body.extend(record)
    header = struct.pack('<IQ4I', 3, uniq, 1, stride, len(FIELDS), len(rows))
    for i, (name, unit) in enumerate(FIELDS):
        kind = b'i' if i < 2 else b'f'
        header += struct.pack('<4s4s3I', name.encode(), kind, unit, i * 4, 4)
    return StarTile.serialize(prefix, header + struct.pack('<I', len(body)), body, stride, bytes(4))


def sexagesimal(value):
    a, b, c = map(int, value.lstrip('+-').split(':'))
    return (-1 if value.startswith('-') else 1) * ((a*60 + b)*60 + c)


def figures(data):
    """Store only HIP segments, the translation key and meridian crossings."""
    modern = json.loads(data)
    if modern['edges_epoch'] != 'B1875':
        raise ValueError('Unexpected constellation boundary epoch')
    crossings = defaultdict(list)
    for edge in modern['edges']:
        _, kind, start, dec, end, other, south, north = edge.split()
        if kind != 'P+':
            continue
        if dec != other:
            raise ValueError('Invalid parallel')
        span = [sexagesimal(v) for v in (start, end, dec)]
        for code in (south, north):
            # Both separated parts of Serpens use the same guide.
            crossings[code.rstrip('12')].append(span)
    result = []
    for figure in modern['constellations']:
        code = figure['id'].split()[-1]
        name = figure['common_name']['native'].replace('Boötes', 'Bootes')
        lines = [[a, b] for chain in figure['lines'] for a, b in zip(chain, chain[1:])]
        result.append(dict(iau=code, name=name, lines=lines, parallels=crossings.pop(code.upper())))
    if crossings or sum(len(c['parallels']) for c in result) != 784:
        raise ValueError('Incomplete constellation selection grid')
    return dict(constellations=result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('hipparcos', type=Path)
    parser.add_argument('modern', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT)
    args = parser.parse_args()
    catalog = verified(args.hipparcos, HIP)
    culture = figures(verified(args.modern, MODERN))
    for relative, data in tiles(catalog):
        path = args.output / 'stars' / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    folder = args.output / 'skycultures/western'
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'index.json').write_text(json.dumps(culture, ensure_ascii=False, separators=(",", ":")) + '\n')


if __name__ == '__main__':
    main()
