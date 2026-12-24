# SPDX-License-Identifier: AGPL-3.0-only
"""One command grammar for the verification runner and its documented examples."""

import argparse


def check_parser(*, add_help=True):
    parser = argparse.ArgumentParser(prog='tools/check.py', allow_abbrev=False, add_help=add_help,
                                     description='Check the viewer, packaging and native models.')
    parser.add_argument('--rebuild', action='store_true',
                        help='Build the viewer and worker kernels from source before testing (Emscripten)')
    parser.add_argument('--browser', nargs='?', choices=('all', 'ui', 'webgl', 'release'), const='all',
                        help='Also run isolated Chrome checks (default: all, ui = full source viewer suite)')
    return parser
