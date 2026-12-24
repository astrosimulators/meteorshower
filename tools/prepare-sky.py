#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Copy the retained sky assets and generate muted diffuse and contour Milky Way atlases."""

from bisect import bisect_right
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from star_catalog import catalog_rows, pack_catalog


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'engine/apps/test-skydata'
TARGET = ROOT / 'site/skydata'


def generate_milky_way_atlases(original, diffuse_atlas, contour_atlas):
    thresholds = (8, 17, 32, 54, 81)
    levels = (0, 17, 34, 59, 91, 127)
    titles = {
        diffuse_atlas: 'Muted diffuse light derived from the Stellarium Milky Way atlas.',
        contour_atlas: 'Five brightness levels derived from the Stellarium Milky Way atlas.',
    }
    properties = (original / 'properties').read_text()
    properties = re.sub(r'^source_md5\s*=.*\n', '', properties, flags=re.MULTILINE)
    for atlas, title in titles.items():
        atlas.mkdir(parents=True, exist_ok=True)
        (atlas / 'properties').write_text(properties.replace(
            'Milkyway survey based on Stellarium milkyway texture.', title))

    contour_tones = bytes(levels[bisect_right(thresholds, value)] for value in range(256))
    with TemporaryDirectory() as temp:
        decoded = Path(temp) / 'source.ppm'
        encoded = Path(temp) / 'atlas.ppm'
        for path in sorted(original.rglob('*.webp')):
            subprocess.run(['dwebp', str(path), '-ppm', '-o', str(decoded)],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with decoded.open('rb') as file:
                header = b''.join(file.readline() for _ in range(3))
                rgb = file.read()
            channels = (rgb[0::3], rgb[1::3], rgb[2::3])
            luminance = bytes((red * 30 + green * 59 + blue * 11) // 100
                              for red, green, blue in zip(*channels))
            diffuse = bytearray(len(rgb))
            for index, channel in enumerate(channels):
                # Keep a trace of the photographic color differences.
                diffuse[index::3] = bytes((2 * color + 23 * gray) // 25
                                           for color, gray in zip(channel, luminance))
            contours = bytearray(len(rgb))
            contours[0::3] = contours[1::3] = contours[2::3] = luminance.translate(contour_tones)
            for atlas, pixels in ((diffuse_atlas, diffuse), (contour_atlas, contours)):
                dest = atlas / path.relative_to(original)
                dest.parent.mkdir(parents=True, exist_ok=True)
                encoded.write_bytes(header + pixels)
                subprocess.run(['cwebp', '-quiet', '-lossless', str(encoded), '-o', str(dest)], check=True)


def main():
    (TARGET / 'stars.bin').write_bytes(pack_catalog(catalog_rows(SOURCE / 'stars')))
    moon = 'surveys/sso/moon'
    shutil.copytree(SOURCE / moon, TARGET / moon, dirs_exist_ok=True)
    culture = TARGET / 'skycultures/western'
    culture.mkdir(parents=True, exist_ok=True)
    for name in ('index.json', 'description.md'):
        shutil.copy2(SOURCE / 'skycultures/western' / name, culture / name)
    generate_milky_way_atlases(SOURCE / 'surveys/milkyway', TARGET / 'surveys/milkyway',
                              TARGET / 'surveys/milkyway-contours')


if __name__ == '__main__':
    main()
