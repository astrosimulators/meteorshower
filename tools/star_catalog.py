# SPDX-License-Identifier: AGPL-3.0-only
"""Shared offline reader for Stellarium's EPHE v2 bright-star tiles."""

import gzip
import hashlib
import math
import struct
import zlib


# HIP → (bundled B−V, reviewed Johnson B−V). Apply only to the pinned
# measurement. Leave V, astrometry and the input tiles untouched.
# HIP 27989 has σ(B−V) = 0.51. Adopt the representative observed value
# (including interstellar reddening) from Neuhäuser et al. 2022, Table 2.
# https://doi.org/10.1093/mnras/stac1969
REVIEWED_BV = {27989: (1.500, 1.780)}


class StarTile:
    """Decode the column descriptors and byte shuffle in the editable input catalog."""

    def __init__(self, path):
        data = path.read_bytes()
        if struct.unpack_from('<4sI', data) != (b'EPHE', 2):
            raise ValueError(f'Unexpected star tile format in {path}')
        pos = 8
        while pos < len(data):
            kind, length = struct.unpack_from('<4sI', data, pos)
            if kind == b'STAR':
                break
            pos += 12 + length  # type, size, payload, CRC
        else:
            raise ValueError(f'Missing STAR chunk in {path}')

        start = pos + 8
        end = start + length
        version, _, flags, stride, columns, rows = struct.unpack_from('<IQ4I', data, start)
        if version != 3 or flags != 1 or data[end:end + 4] != bytes(4):
            raise ValueError(f'Expected a shuffled v3 table with reserved CRC in {path}')
        self.fields = {}
        pos = start + 28
        for _ in range(columns):
            name, kind, unit, offset, width = struct.unpack_from('<4s4s3I', data, pos)
            self.fields[name.rstrip(b'\0')] = (kind[:1], unit, offset, width)
            pos += 20
        size, compressed = struct.unpack_from('<2I', data, pos)
        pos += 8
        if pos + compressed != end or size != stride * rows:
            raise ValueError(f'Unexpected star table size in {path}')
        packed = zlib.decompress(data[pos:end])
        if len(packed) != size:
            raise ValueError(f'Incomplete star table in {path}')
        self.body = bytearray(size)
        for i in range(stride):
            self.body[i::stride] = packed[i * rows:(i + 1) * rows]
        self.rows, self.stride = rows, stride

    def offset(self, name, kind, unit):
        actual, units, offset, width = self.fields[name]
        if (actual, units, width) != (kind, unit, 4) or offset + width > self.stride:
            raise ValueError(f'Unexpected star column {name!r}')
        return offset

    @staticmethod
    def serialize(prefix, header, body, stride, suffix):
        shuffled = b''.join(body[i::stride] for i in range(stride))
        packed = zlib.compress(shuffled)
        payload = header + struct.pack('<I', len(packed)) + packed
        return prefix + struct.pack('<I', len(payload)) + payload + suffix


# Little-endian counts for 12 faces and 48 children, then HIP and five
# binary32 fields per star. The engine uses the same order for culling.
ROW = struct.Struct('<I5f')
TILES = 12 + 48
STARS = 15527


def catalog_rows(source):
    groups = [[] for _ in range(TILES)]
    seen = set()
    for path, tile in reviewed_tiles(source):
        order, pix = int(path.parents[1].name[6:]), int(path.stem[4:])
        group = groups[(0 if order == 0 else 12) + pix]
        if order not in (0, 1) or not 0 <= pix < 12 << (2 * order) or group:
            raise ValueError(f'Invalid tile {path}')
        columns = (b'hip', b'hd', b'vmag', b'ra', b'de', b'plx', b'pra', b'pde', b'bv')
        units = (0, 0, 3 << 16, 1 << 16, 1 << 16, (1 << 16) + 7, 6 << 16, 6 << 16, 0)
        for i, (name, unit) in enumerate(zip(columns, units)):
            if tile.offset(name, b'i' if i < 2 else b'f', unit) != i * 4:
                raise ValueError(f'Unexpected column in {path}')
        for hip, _, v, ra, de, plx, pra, pde, bv in struct.iter_unpack('<ii7f', tile.body):
            # These input tiles contain positions only. Never silently
            # discard proper motion if a future catalog supplies it.
            if hip in seen or not 0 < hip < 1 << 17 or pra or pde:
                raise ValueError(f'Unexpected HIP record {hip}')
            seen.add(hip)
            group.append((hip, v, ra, de, plx, bv))
        group.sort(key=lambda row: row[1])
    if len(seen) != STARS or not all(groups[:12]):
        raise ValueError('Incomplete Hipparcos catalog')
    return groups


def pack_catalog(groups):
    body = b''.join(ROW.pack(*r) for group in groups for r in group)
    counts = struct.pack(f'<{TILES}H', *map(len, groups))
    shuffled = b''.join(body[i::ROW.size] for i in range(ROW.size))
    return b'HIP2' + zlib.compress(counts + shuffled, 9)


def reviewed_tiles(source):
    """Apply photometry to in-memory input rows, never to the originals."""
    pending = set(REVIEWED_BV)
    for path in sorted(source.rglob('*.eph')):
        tile = StarTile(path)
        hip = tile.offset(b'hip', b'i', 0)
        bv = tile.offset(b'bv', b'f', 0)
        for row in range(0, len(tile.body), tile.stride):
            key, = struct.unpack_from('<i', tile.body, row + hip)
            if key not in REVIEWED_BV:
                continue
            expected, adopted = REVIEWED_BV[key]
            original, = struct.unpack_from('<f', tile.body, row + bv)
            if key not in pending or not math.isclose(original, expected, abs_tol=1e-6):
                raise ValueError(f'Review photometry for HIP {key} before updating tiles')
            struct.pack_into('<f', tile.body, row + bv, adopted)
            pending.remove(key)
        yield path.relative_to(source), tile
    if pending:
        raise ValueError(f'Missing reviewed HIP numbers {sorted(pending)}')


# ESA SP-1200, NASA HEASARC Hipparcos TDAT mirror.
HIP = 'e0e1e94344ada0010a1843c03cd4fc0e5276d28c5e2770bd86b7361ecc0fe10d'


def verified(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'Unreviewed catalog input {path}')
    return data


def hipparcos(data):
    header, body = gzip.decompress(data).decode().split('<DATA>')
    columns = header.splitlines()[-2].split('= ')[-1].split()
    for line in body.splitlines():
        if '|' in line:
            yield dict(zip(columns, line.split('|')))
