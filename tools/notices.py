# SPDX-License-Identifier: AGPL-3.0-only
"""Compile one bilingual page from the local license files, without network access."""

import hashlib
from html import escape
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = 'site/entry/notices.html'
INCLUDE = re.compile(r'{{notice:([\w./-]+)}}')
# Scan only notice documents. A template cannot include arbitrary project files.
DOCUMENTS = ('notices/*.txt', 'engine/ext_src/*/LICENSE*', 'engine/ext_src/*/COPYING',
             'engine/ext_src/*/PATENTS', 'engine/ext_src/*/AUTHORS', 'engine/data/font/OFL',
             'site/fonts/*-OFL.txt', 'site/skydata/landscapes/*/GPL-*.txt')

# Originals distributed with the converted imagery, independent of runtime assets.
IMAGE_SOURCES = {
    'skydata/landscapes/guereins/source.zip': '5b9f592314015fc3a6dc865ed5f8cd12b0dcbdae08ea2c9bccb242ea390be06c',
    'skydata/landscapes/atlantic-cliffs/source.zip': '90a8fc3e2e62ff01ff4aa8ed2a36b3ebb9aa186d6b7bcb4ccf17c5cc80591150',
}


def reviewed_assets():
    """The non-code files approved for redistribution. See ASSETS.md."""
    files = {
        'LICENSE', 'credits.html', 'credits.zh-CN.html', 'source.html',
        'fonts/NotoSansSC-OFL.txt', 'fonts/NotoSansSC-sky.ttf',
        'icons/meteor-shower-180.png', 'icons/meteor-shower.svg',
        'skydata/galactic-light.bin', 'skydata/galaxy.bin', 'skydata/stars.bin',
        'skydata/places.json', 'skydata/world-land.json',
        'skydata/skycultures/western/description.md', 'skydata/skycultures/western/index.json',
        'skydata/landscapes/atlantic-cliffs/GPL-2.0.txt',
        'skydata/landscapes/atlantic-cliffs/description.en.utf8',
        'skydata/landscapes/high-tatras/description.en.utf8',
        *IMAGE_SOURCES,
    }
    surveys = {'milkyway', 'milkyway-contours', 'sso/moon'}
    roots = [f'skydata/surveys/{name}' for name in surveys]
    for name in ('atlantic-cliffs', 'guereins', 'high-tatras'):
        root = f'skydata/landscapes/{name}'
        roots.append(root)
        files.update(f'{root}/{file}' for file in ('coverage.bin', 'preview.webp', 'surface.webp'))
    for root in roots:
        files.add(f'{root}/properties')
        files.add(f'{root}/Norder0/Allsky.webp')
        files.update(f'{root}/Norder0/Dir0/Npix{i}.webp' for i in range(12))
    return files


def verify_sources(directory, page):
    directory = directory.resolve()
    for name, digest in IMAGE_SOURCES.items():
        path = directory / name
        if (f'href="{name}"' not in page or path.resolve() != path or
                not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            raise ValueError(f'Missing or changed image source or link: {name}')


def render(root=ROOT):
    root = root.resolve()
    template = (root / TEMPLATE).read_text(encoding='utf-8')
    verify_sources(root / 'site', template)
    vendors = {p.name for p in (root / 'engine/ext_src').iterdir() if p.is_dir()}
    entries = set()
    for key, block in re.findall(r'<details id="([\w-]+)">(.*?)</details>', template, re.S):
        if key in entries:
            raise ValueError(f'Duplicate notice ID in {TEMPLATE}: {key}')
        if '<summary>' not in block or not INCLUDE.search(block):
            raise ValueError(f'Incomplete notice section in {TEMPLATE}: {key}')
        entries.add(key)
    if missing := vendors - entries:
        raise ValueError(f'Missing vendor notices in {TEMPLATE}: {sorted(missing)}')
    if '{{' in INCLUDE.sub('', template):
        raise ValueError(f'Unknown template marker in {TEMPLATE}')

    pending = {p.relative_to(root).as_posix() for pattern in DOCUMENTS for p in root.glob(pattern)}

    def include(match):
        name = match[1]
        path = root / name
        if name not in pending or path.resolve() != path:
            raise ValueError(f'Missing, invalid or repeated notice: {name}')
        pending.remove(name)
        text = path.read_text(encoding='utf-8')
        if not text.strip():
            raise ValueError(f'Empty notice: {name}')
        return f'<pre>{escape(text, quote=False)}</pre>'

    page = INCLUDE.sub(include, template)
    if pending:
        raise ValueError(f'Unreferenced notices in {TEMPLATE}: {sorted(pending)}')
    return page
