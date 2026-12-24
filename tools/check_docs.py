#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Check the simulator's Markdown links and task routes offline."""

from functools import lru_cache
from pathlib import Path
import re
import shlex
from urllib.parse import unquote, urlsplit

from check_cli import check_parser

ROOT = Path(__file__).resolve().parents[1]
ENTRY = ROOT / 'AGENTS.md'
# Our docs use inline links, reference definitions, ATX headings and fenced code.
LINK = re.compile(r'\]\(([^\s)]+)|^ {0,3}\[[^\]]+\]:\s*(\S+)')
DEFINITION = re.compile(r'^ {0,3}\[([^\]]+)\]:\s*\S')
REFERENCE = re.compile(r'\]\[([^\]]+)\]')
HEADING = re.compile(r'^#{1,6}\s+(.+?)\s*$')
# Topics can move between routes without prescribing row order or count.
TOPICS = set('startup dialogs locations sharing zoom annual sampling afterglows twilight '
             'exposure panoramas performance assets build guidance'.split())
CHECK_COMMAND = re.compile(r'(?:^\s*|`)python3 (?:-B )?tools/check\.py\b([^`]*)')
CHECK_OPTIONS = re.compile(r'`(--(?:browser|rebuild)\b[^`]*)`')


def prose(path):
    fence = None
    for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        marker = line.lstrip()[:3]
        if marker in ('```', '~~~'):
            if fence is None:
                fence = marker
            elif fence == marker:
                fence = None
        elif fence is None:
            yield number, re.sub(r'`[^`]*`', '', line)


@lru_cache(None)
def anchors(path):
    if path.suffix == '.html':
        return set(re.findall(r'\sid=["\']([^"\']+)', path.read_text(encoding='utf-8')))
    ids = set()
    for _, line in prose(path):
        heading = HEADING.match(line)
        if heading:
            slug = re.sub(r'[^\w -]', '', heading[1].lower()).replace(' ', '-')
            key = slug
            n = 0
            while key in ids:
                n += 1
                key = f'{slug}-{n}'
            ids.add(key)
    return ids


@lru_cache(None)
def names(directory):
    return {p.name for p in directory.iterdir()} if directory.is_dir() else set()


def local_target(page, href):
    url = urlsplit(href)
    if url.scheme or url.netloc:
        return None
    target = page.parent if url.path else page
    for part in Path(unquote(url.path)).parts:
        if part == '..' and target != ROOT:
            target = target.parent
        elif part in names(target) and not (target / part).is_symlink():
            target /= part
        else:
            raise ValueError('missing, mis-cased or non-project path')
    if target.parent == ROOT / 'site' and target.name in ('index.html', 'notices.html'):
        raise ValueError(f'link to site/entry/{target.name} instead of the generated page')
    if url.fragment and target.suffix in ('.md', '.html') and unquote(url.fragment) not in anchors(target):
        raise ValueError('missing anchor')
    return target


def check():
    pages = {*ROOT.glob('*.md'), *(ROOT / 'docs').rglob('*.md'), ROOT / 'engine/FORK.md', ROOT / 'README.md'}
    problems = []
    graph = {}
    topics = set()
    parser = check_parser(add_help=False)
    count = routes = 0
    if not ENTRY.is_file() or ENTRY.stat().st_size > 8192 or len(ENTRY.read_bytes().splitlines()) > 150:
        problems.append('AGENTS.md must exist and fit within 150 lines and 8 KiB.')
    for page in sorted(pages):
        if not page.is_file() or page.is_symlink():
            problems.append(f'{page.relative_to(ROOT)}: missing project document')
            continue
        edges = graph[page] = set()
        # Parse examples, never execute commands from Markdown.
        for number, line in enumerate(page.read_text(encoding='utf-8').splitlines(), 1):
            for example in CHECK_COMMAND.findall(line) + CHECK_OPTIONS.findall(line):
                try:
                    parser.parse_args(shlex.split(example))
                except (ValueError, SystemExit):
                    problems.append(f'{page.relative_to(ROOT)}:{number}: invalid check.py options {example.strip()}')
        in_routes = False
        lines = list(prose(page))
        defined = {match[1].casefold() for _, line in lines if (match := DEFINITION.match(line))}
        for number, line in lines:
            for label in REFERENCE.findall(line):
                if label.casefold() not in defined:
                    problems.append(f'{page.relative_to(ROOT)}:{number}: undefined reference [{label}]')
            if line.startswith('## '):
                in_routes = page == ENTRY and line == '## Task routes'
            row = set()
            for match in LINK.finditer(line):
                href = match[1] or match[2]
                try:
                    target = local_target(page, href)
                except ValueError as error:
                    problems.append(f'{page.relative_to(ROOT)}:{number}: {href} ({error})')
                    continue
                if target:
                    count += 1
                    row.add(target)
            edges.update(row & pages)
            if in_routes and line.startswith('|') and not line.startswith(('| Task |', '| ---')):
                routes += 1
                cells = line.strip().strip('|').split('|')
                topics.update(re.findall(r'\w+', cells[0].lower()))
                if len(cells) != 4 or not all(cell.strip() for cell in cells):
                    problems.append(f'AGENTS.md:{number}: provide task, implementation, guide and checks')
                elif not row & pages or not any(p.is_file() and p.suffix != '.md' for p in row):
                    problems.append(f'AGENTS.md:{number}: route needs a guide and an implementation link')
    if missing := TOPICS - topics:
        problems.append('AGENTS.md: missing task topics: ' + ', '.join(sorted(missing)))
    for entry in (ENTRY, ROOT / 'README.md'):
        seen = set()
        pending = {entry}
        while pending:
            page = pending.pop()
            seen.add(page)
            pending.update(graph.get(page, set()) - seen)
        for path in sorted(pages - seen):
            problems.append(f'{path.relative_to(ROOT)}: unreachable from {entry.name}')
    if problems:
        raise SystemExit('\n'.join(problems))
    print(f'Documentation passed: {len(pages)} pages, {count} local links, {routes} task routes.', flush=True)


if __name__ == '__main__':
    check()
