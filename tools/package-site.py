#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Generate the viewer and notices for development or a static deployment."""

import argparse
import base64
from html import escape
import hashlib
import json
from pathlib import Path
import re
import subprocess
from shutil import copy2
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

import build_record
import notices


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'site'
ENTRY = SITE / 'entry'
BUNDLE_ENTRIES = ('app.js', 'meteor/meteor-worker.js', 'sky/panorama-worker.js')
# Keep the data requests on the same critical path as the WASM download.
SKY_TABLES = ('skydata/stars.bin', 'skydata/galactic-light.bin')
INDEX_ASSETS = {
    'src': ('vendor/stellarium-web-engine.js', 'app.js'),
    'href': ('vendor/stellarium-web-engine.wasm', *SKY_TABLES,
             *(f'styles/{path.name}' for path in sorted((SITE / 'styles').glob('*.css')))),
}


def site_files():
    """One inventory for module checks, versioning and release copies.

    Local comparison builds are mounted as symlinks. Path.rglob skips
    directory links and the explicit test excludes linked files too.
    """
    for path in sorted(SITE.rglob('*')):
        if path.parent == SITE and path.name in PAGE_RENDERERS:
            continue
        if ENTRY not in path.parents and not path.is_symlink() and path.is_file():
            yield path


def is_module(path):
    return path.suffix == '.js' and path.parent != SITE / 'vendor'


def check_assets():
    """Review non-code additions before they can enter a release."""
    expected = notices.reviewed_assets() | {f'vendor/{name}' for name in build_record.OUTPUTS}
    actual = {p.relative_to(SITE).as_posix() for p in site_files()
              if not is_module(p) and not (p.parent == SITE / 'styles' and p.suffix == '.css')}
    if expected != actual:
        raise ValueError(f'Unreviewed assets: {sorted(actual - expected)}. '
                         f'Missing assets: {sorted(expected - actual)}')


def check_modules(inputs):
    """Walk esbuild's resolved imports, including side effects and dynamic imports."""
    modules = {p.relative_to(SITE).as_posix() for p in site_files() if is_module(p)}
    visited = set()
    active = []

    def visit(source):
        if source in active:
            cycle = active[active.index(source):] + [source]
            raise ValueError('Circular app import: ' + ' -> '.join(cycle))
        if source in visited:
            return
        if source not in modules or source not in inputs:
            raise ValueError(f'Unexpected app module: {source}')
        active.append(source)
        for dependency in inputs[source]['imports']:
            target = dependency['path']
            if dependency.get('external'):
                if source == 'meteor/meteor-fragments.js' and target == 'node:fs/promises':
                    continue
                raise ValueError(f'Unexpected external import: {source} -> {target}')
            if target.startswith('ui/') and not source.startswith('ui/') and source != 'app.js':
                raise ValueError(f'Only the app entry point may connect the UI to the model: {source} -> {target}')
            visit(target)
        active.pop()
        visited.add(source)

    for entry in BUNDLE_ENTRIES:
        visit(entry)
    if unused := modules - visited:
        raise ValueError(f'Unreferenced app modules: {sorted(unused)}')


def logo_symbol():
    """Use the tab icon's artwork and viewBox at both viewer sizes."""
    svg = (SITE / 'icons/meteor-shower.svg').read_text(encoding='utf-8').strip()
    tag, body = svg.split('>', 1)
    view_box = re.search(r'viewBox="[^"]+"', tag)
    if not tag.startswith('<svg ') or not view_box or not body.endswith('</svg>'):
        raise ValueError('Expected a meteor-shower.svg with a viewBox')
    return f'<symbol id="brand-icon" {view_box[0]}>{body.removesuffix("</svg>")}</symbol>'


def integrity(path):
    digest = hashlib.sha384((SITE / path).read_bytes()).digest()
    return 'sha384-' + base64.b64encode(digest).decode('ascii')


def render_index():
    font = 'fonts/NotoSansSC-sky.ttf'
    parts = {
        'skyFont': f'<meta id="sky-font" data-path="{font}" content="{integrity(font)}">',
        'skyTables': '\n  '.join(f'<link rel="preload" as="fetch" href="{escape(path)}" crossorigin>'
                                  for path in SKY_TABLES),
        'base': (SITE / 'styles/base.css').read_text(encoding='utf-8'),
        'gestureStyles': (ENTRY / 'gestures.css').read_text(encoding='utf-8'),
        'splash': (ENTRY / 'startup.css').read_text(encoding='utf-8'),
        'gestures': (ENTRY / 'gestures.js').read_text(encoding='utf-8'),
        'startup': (ENTRY / 'startup.js').read_text(encoding='utf-8'),
        'logo': logo_symbol(),
        'wordmarks': (ENTRY / 'wordmarks.svg').read_text(encoding='utf-8'),
    }
    template = (ENTRY / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'{{(\w+)}}', lambda match: parts.pop(match[1]).strip(), template)
    if parts:
        raise ValueError(f'Missing entry placeholders for {", ".join(parts)}')
    # A successful short HTTP 200 may still be syntactically valid CSS.
    return re.sub(r'as="style" href="(styles/[^"]+)"',
                  lambda m: f'{m[0]} integrity="{integrity(m[1])}"', html)


PAGE_RENDERERS = {'index.html': render_index, 'notices.html': notices.render}


def build_id(pages):
    digest = hashlib.sha256()
    for name, text in pages.items():
        digest.update(name.encode() + b'\0' + hashlib.sha256(text.encode()).digest())
    for path in site_files():
        name = path.relative_to(SITE).as_posix()
        data = path.read_bytes()
        if path.suffix == '.html':
            data = re.sub(rb'\?v=[0-9a-f]{12}(?=")', b'', data)
        digest.update(name.encode() + b'\0' + hashlib.sha256(data).digest())
    return digest.hexdigest()[:12]


def stamp_html(page, version, text):
    for attribute, assets in INDEX_ASSETS.items():
        for asset in assets:
            pattern = rf'{attribute}="{re.escape(asset)}(?:\?v=[^"]+)?"'
            text = re.sub(pattern, f'{attribute}="{asset}?v={version}"', text)
    if not page.exists() or page.read_text(encoding='utf-8') != text:
        page.write_text(text, encoding='utf-8')


def write_pages(directory, version, pages):
    for name, text in pages.items():
        stamp_html(directory / name, version, text)
    for page in directory.glob('*.html'):
        if page.name not in pages and not page.is_symlink():
            stamp_html(page, version, page.read_text(encoding='utf-8'))


def bundle_modules(destination):
    # Keep import.meta.url relative to the worker entry for its WASM file.
    # The native Node test loader is only reached for file: URLs.
    esbuild = ROOT / 'node_modules/.bin/esbuild'
    if not esbuild.is_file():
        raise SystemExit('Run npm ci before packaging the viewer.')
    # Validate the same build we ship before writing anything to the output directory.
    with TemporaryDirectory() as temp:
        metadata = Path(temp) / 'graph.json'
        bundles = Path(temp) / 'bundles'
        subprocess.run([esbuild, *BUNDLE_ENTRIES, '--bundle', '--minify', '--format=esm',
                        '--target=es2022', '--external:node:fs/promises', '--outbase=.', f'--outdir={bundles}',
                        f'--metafile={metadata}', '--legal-comments=inline',
                        '--banner:js=// Simulator code SPDX-License-Identifier: AGPL-3.0-only', '--log-level=warning'],
                       cwd=SITE, check=True)
        check_modules(json.loads(metadata.read_text(encoding='utf-8'))['inputs'])
        for entry in BUNDLE_ENTRIES:
            (destination / entry).parent.mkdir(parents=True, exist_ok=True)
            copy2(bundles / entry, destination / entry)


def package(destination, version, pages, source_url):
    destination.mkdir(parents=True, exist_ok=True)
    bundle_modules(destination)
    for source in site_files():
        if not is_module(source):
            target = destination / source.relative_to(SITE)
            target.parent.mkdir(parents=True, exist_ok=True)
            copy2(source, target)
    write_pages(destination, version, pages)
    (destination / '.nojekyll').touch()

    if source_url:
        href = escape(source_url, quote=True)
        for name in ('credits.html', 'credits.zh-CN.html', 'notices.html'):
            page = destination / name
            text = page.read_text(encoding='utf-8')
            text, count = re.subn(r'(data-source-link href=")[^"]*(")',
                                  lambda match: match[1] + href + match[2], text)
            if count != 1:
                raise SystemExit(f'Missing corresponding-source link in {page.name}')
            page.write_text(text, encoding='utf-8')
        (destination / 'source.html').unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--stamp', action='store_true', help='Update the development HTML in place')
    mode.add_argument('--output', type=Path, help='Create a static release in an empty directory')
    parser.add_argument('--source-url', help='Exact corresponding source for a public deployment')
    args = parser.parse_args()
    if args.source_url:
        url = urlsplit(args.source_url)
        if url.scheme != 'https' or not url.netloc or any(x in args.source_url for x in '"<>'):
            raise SystemExit('The corresponding-source URL must use HTTPS.')
    check_assets()
    pages = {name: render() for name, render in PAGE_RENDERERS.items()}
    version = build_id(pages)
    if args.stamp:
        write_pages(SITE, version, pages)
    else:
        build_record.verify_build()
        output = args.output.resolve()
        if output.is_relative_to(SITE) or (output.exists() and (not output.is_dir() or any(output.iterdir()))):
            parser.error('Choose an empty output directory outside site/.')
        package(output, version, pages, args.source_url)
    print(f'Site build {version}')


if __name__ == '__main__':
    main()
