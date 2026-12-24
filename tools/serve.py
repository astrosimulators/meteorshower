#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Serve this checkout of Meteor Shower Simulator."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit


SITE = Path(__file__).resolve().parents[1] / 'site'
LIVE_EXTENSIONS = {'.html', '.css', '.js', '.wasm'}


class PreviewServer(ThreadingHTTPServer):
    # Cold loads request many sky tiles alongside the application modules.
    request_queue_size = 128


class PreviewHandler(SimpleHTTPRequestHandler):
    def is_live_asset(self):
        path = urlsplit(self.path).path
        return path.endswith('/') or Path(path).suffix in LIVE_EXTENSIONS

    def send_head(self):
        if self.is_live_asset():
            # A browser with a copy from the old server may still send this
            # header. Return a fresh copy even after edits within one second.
            del self.headers['If-Modified-Since']
        return super().send_head()

    def end_headers(self):
        if self.is_live_asset():
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bind_address', nargs='?', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765, help='Preview port (0 selects a free port)')
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error('Choose a port from 0 to 65535.')
    handler = partial(PreviewHandler, directory=SITE)
    try:
        server = PreviewServer((args.bind_address, args.port), handler)
    except OSError as error:
        parser.error(f'Cannot serve {SITE.parent} on {args.bind_address}:{args.port} ({error}). '
                     'Use --port 0 for an available port.')
    with server:
        subprocess.run([sys.executable, Path(__file__).with_name('package-site.py'), '--stamp'], check=True)
        print(f'Serving {SITE.parent} at http://{args.bind_address}:{server.server_port}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
