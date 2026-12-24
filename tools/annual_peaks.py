#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Rebuild the annual shower table with the bundled ERFA and engine clock."""

from pathlib import Path
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
TABLE = ROOT / 'site/showers/annual-peaks.js'


def generate():
    with tempfile.TemporaryDirectory() as temp:
        binary = Path(temp) / 'annual-peaks'
        subprocess.run(['cc', '-O2', '-Iengine/src', '-Iengine/ext_src/json', '-Iengine/ext_src/uthash', '-Iengine/ext_src/erfa',
                        '-include', 'stdbool.h', '-include', 'engine/src/log.h', '-DLOG_LEVEL=99',
                        'tools/annual-peaks.c', 'engine/ext_src/erfa/erfa.c',
                        'engine/src/algos/utctt.c', 'engine/src/algos/deltat.c', '-lm', '-o', binary],
                       cwd=ROOT, check=True)
        return subprocess.check_output([binary])


if __name__ == '__main__':
    TABLE.write_bytes(generate())
