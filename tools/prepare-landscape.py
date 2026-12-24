#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Convert a spherical PNG or the original Guéreins panels to level-zero HiPS."""

import argparse
import math
from pathlib import Path
import struct
import subprocess
import tempfile
from zipfile import ZipFile


FACES = (
    (1, 0), (3, 0), (5, 0), (7, 0),
    (0, -1), (2, -1), (4, -1), (6, -1),
    (1, -2), (3, -2), (5, -2), (7, -2),
)


def face_coordinates(face, u, v):
    # HiPS stores the image axes transposed relative to HEALPix face UV.
    face_x, face_y = FACES[face]
    x = (face_x + v - u) * math.pi / 4
    y = face_y + v + u
    if abs(y) <= 1:
        return x, math.asin(y * 2 / 3)

    sigma = 2 - abs(y)
    center = (2 * math.floor(x * 2 / math.pi) + 1) * math.pi / 4
    longitude = center + (x - center) / sigma
    altitude = math.asin(math.copysign(1 - sigma * sigma / 3, y))
    return longitude, altitude


def sample(source, width, height, x, y):
    left = math.floor(x)
    top = math.floor(y)
    wx, wy = x - left, y - top
    pixels = (
        ((min(max(top, 0), height - 1) * width + left % width) * 4, (1 - wx) * (1 - wy)),
        ((min(max(top, 0), height - 1) * width + (left + 1) % width) * 4, wx * (1 - wy)),
        ((min(max(top + 1, 0), height - 1) * width + left % width) * 4, (1 - wx) * wy),
        ((min(max(top + 1, 0), height - 1) * width + (left + 1) % width) * 4, wx * wy),
    )
    # Interpolate premultiplied colors so hidden sky pixels do not tint the horizon.
    coverage = [(index, source[index + 3] * weight) for index, weight in pixels]
    alpha = sum(weight for _, weight in coverage)
    if alpha < 0.5:
        return b'\0\0\0\0'
    return bytes([
        *(round(sum(source[index + channel] * weight for index, weight in coverage) / alpha)
          for channel in range(3)),
        round(alpha),
    ])


def render_face(face, size, project):
    result = bytearray()
    for row in range(size):
        for col in range(size):
            result.extend(project(*face_coordinates(face, (col + 0.5) / size, (row + 0.5) / size)))
    return result


def decode(png):
    width, height = struct.unpack('>II', png[16:24])
    source = bytearray(subprocess.check_output([
        'ffmpeg', '-v', 'error', '-i', 'pipe:0', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-',
    ], input=png))
    if len(source) != width * height * 4:
        raise ValueError('Expected one RGBA frame')
    return source, width, height


def spherical(path, rotation, opaque):
    source, width, height = decode(path.read_bytes())
    if width != 2 * height:
        raise ValueError('Expected a 2:1 equirectangular landscape')
    if opaque != 255:
        source[3::4] = source[3::4].translate(bytes(
            255 if alpha >= opaque else alpha for alpha in range(256)
        ))

    def project(lon, alt):
        x = (-0.25 - (lon + rotation) / math.tau) * width - 0.5
        y = (0.5 - alt / math.pi) * height - 0.5
        return sample(source, width, height, x, y)
    return project


def digitized_panel(data, size, *, ground):
    # Match the panel scans to the meadow exposed in the viewer. The
    # separately photographed ground is darker and has more colour noise.
    # Calibrate once before sampling so the preview and tiles agree.
    import numpy as np
    from scipy.ndimage import gaussian_filter

    pixels = np.frombuffer(data, np.uint8).reshape(size, size, 4)
    rgb = pixels[..., :3].astype(np.float32)
    if ground:
        rgb *= (1.03, 1.10, 1.02)
    else:
        rgb *= (0.94, 0.99, 0.88)
    # Restore local luminance attenuated by the two bilinear passes.
    # Normalize the blur by coverage to avoid outlining the skyline.
    alpha = pixels[..., 3].astype(np.float32) / 255
    light = rgb @ np.array([.213, .715, .072], dtype=np.float32)
    smooth = gaussian_filter(light * alpha, .85) / np.maximum(gaussian_filter(alpha, .85), .001)
    detail = light - smooth
    if ground:
        # Keep the fine grass detail while reducing red/green speckle.
        chroma = rgb - light[..., None]
        rgb = light[..., None] + gaussian_filter(chroma, (.95, .95, 0))
    pixels[..., :3] = np.clip(np.rint(rgb + .5 * detail[..., None]), 0, 255)
    return data


def guereins(path):
    # Eight 45-degree cylindrical images and a downward-facing ground plane.
    with ZipFile(path) as archive:
        def panel(key, size):
            data, w, h = decode(archive.read(f'guereins{key}.png'))
            if w != size or h != size:
                raise ValueError('Unexpected Guéreins panel size')
            return digitized_panel(data, size, ground=key == 'b')
        sides = [panel(i, 256) for i in range(1, 9)]
        ground = panel('b', 512)
    strip = b''.join(tile[y:y+1024] for y in range(0, 256*1024, 1024) for tile in sides)

    # Level the panorama before either projection. Calibrated from skyline
    # landmarks, in degrees. The side and ground photos overlap at the seam.
    rx, ry = math.radians(2.75), math.radians(-.58)
    cx, sx, cy, sy = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry)

    # Restore a one-output-pixel silhouette from the prefiltered panel
    # alpha. Preserve the half-coverage crossing used for terrain tests.
    edge = bytes(min(255, max(0, 2*a - 127)) for a in range(256))

    def project(lon, alt):
        x, y = math.cos(lon)*math.cos(alt), math.sin(lon)*math.cos(alt)
        y, z = cx*y - sx*math.sin(alt), sx*y + cx*math.sin(alt)
        x, z = cy*x + sy*z, cy*z - sy*x
        radius = math.hypot(x, y)
        if z > .32*radius:
            return bytes(4)
        if z >= -.48*radius:
            u = 237 - math.atan2(y, x) * 2048 / math.tau
            side = sample(strip, 2048, 256, u, 96 - 320*z/radius)
            if z >= -.41*radius:
                return side[:3] + side[3:].translate(edge)
        # The ground panel is rotated 45 degrees. Its inscribed circle
        # reaches the side panels at the 21.4 degree ground depression.
        k = 256 * math.tan(math.radians(21.4)) / (-z * math.sqrt(2))
        floor = sample(ground, 512, 512, 255.5 + k*(x+y), 255.5 + k*(y-x))
        if z < -.48*radius:
            return floor
        t = (-z/radius - .41) / .07
        t = t*t*(3 - 2*t)
        return bytes(round(a + t*(b-a)) for a, b in zip(side, floor))
    return project


def write_webp(path, width, height, pixels):
    pam = f'P7\nWIDTH {width}\nHEIGHT {height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n'
    with tempfile.NamedTemporaryFile(suffix='.pam') as image:
        image.write(pam.encode('ascii') + pixels)
        image.flush()
        subprocess.run(['cwebp', '-quiet', '-q', '86', '-m', '6', '-alpha_q', '100',
                        '-o', str(path), '--', image.name], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--guereins', action='store_true', help='Read the nine-panel source archive')
    parser.add_argument('destination', type=Path)
    parser.add_argument('--rotation', type=float, default=0, help='Stellarium angle_rotatez in degrees')
    parser.add_argument('--opaque-alpha', type=int, default=255,
                        help='Restore opaque terrain in masks with slightly translucent interiors')
    args = parser.parse_args()
    if args.guereins:
        if args.rotation or args.opaque_alpha != 255:
            parser.error('Rotation and alpha corrections apply only to spherical sources')
        project = guereins(args.source)
        args.destination.mkdir(parents=True, exist_ok=True)
        preview = b''.join(project(math.radians(89-x), math.radians(23-y))
                           for y in range(60) for x in range(96))
        write_webp(args.destination / 'preview.webp', 96, 60, preview)
    else:
        project = spherical(args.source, math.radians(args.rotation), args.opaque_alpha)

    tiles = args.destination / 'Norder0' / 'Dir0'
    tiles.mkdir(parents=True, exist_ok=True)
    overview_size = 64
    stride = 3 * overview_size * 4
    overview = bytearray(stride * 4 * overview_size)
    for face in range(len(FACES)):
        pixels = render_face(face, 512, project)
        write_webp(tiles / f'Npix{face}.webp', 512, 512, pixels)
        pixels = render_face(face, overview_size, project)
        tile_row = overview_size * 4
        start = face // 3 * stride * overview_size + face % 3 * tile_row
        for row in range(overview_size):
            offset = start + row * stride
            overview[offset:offset + tile_row] = pixels[row * tile_row:(row + 1) * tile_row]
    write_webp(tiles.parent / 'Allsky.webp', 3 * overview_size, 4 * overview_size, overview)


if __name__ == '__main__':
    main()
