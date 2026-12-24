# SPDX-License-Identifier: AGPL-3.0-only
"""Pair the bundled browser binaries with the native source tree, outside site/."""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RECORD = ROOT / 'engine/native-build.json'
OUTPUTS = ('stellarium-web-engine.js', 'stellarium-web-engine.wasm', 'meteor-flight.wasm', 'panorama.wasm')


def inputs_digest():
    # Include headers, generated tables, embedded data, JS glue and the compiler recipe.
    # Use project-relative names and contents so checkout paths and file times do not matter.
    files = [ROOT / 'tools/build-engine.py', ROOT / 'engine/tools/make-assets.py']
    for directory in ('engine/src', 'engine/ext_src', 'engine/data', 'physics'):
        files.extend(p for p in (ROOT / directory).rglob('*') if p.is_file() and
                     p.suffix in {'.c', '.cpp', '.h', '.inl', '.js', '.glsl', '.ini', '.png', '.ttf'})
    digest = hashlib.sha256()
    for path in sorted(files):
        digest.update(path.relative_to(ROOT).as_posix().encode() + b'\0')
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def outputs():
    return {name: hashlib.sha256((ROOT / 'site/vendor' / name).read_bytes()).hexdigest()
            for name in OUTPUTS}


def record_build(inputs):
    if inputs != inputs_digest():
        raise SystemExit('Native sources changed during compilation. Rebuild again.')
    record = {'inputs': inputs, 'outputs': outputs()}
    RECORD.write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')


def verify_build():
    try:
        record = json.loads(RECORD.read_text(encoding='utf-8'))
        if record == {'inputs': inputs_digest(), 'outputs': outputs()}:
            return
    except (FileNotFoundError, ValueError):
        pass
    raise SystemExit('Native inputs or site/vendor files differ from engine/native-build.json. '
                     'Run python3 tools/check.py --rebuild before testing.')


if __name__ == '__main__':
    verify_build()
