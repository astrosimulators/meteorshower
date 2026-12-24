# SPDX-License-Identifier: AGPL-3.0-only
"""Run the existing DevTools checks against isolated, loopback-only test sites."""

from functools import partial
import os
from pathlib import Path
from shutil import copy2, which
import subprocess
import tempfile
import threading
import time
from urllib.parse import urlsplit

from serve import SITE, PreviewHandler, PreviewServer


class TestHandler(PreviewHandler):
    def log_message(self, *args):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass  # The lifecycle suite navigates away during transfers.

    def log_request(self, code='-', size='-'):
        # Worker fetches live outside the page's DevTools network session.
        if code == 200:
            self.server.loaded.add(urlsplit(self.path).path)


def chrome_port(process, profile):
    active = profile / 'DevToolsActivePort'
    for _ in range(150):
        if process.poll() is not None:
            break
        if active.exists():
            lines = active.read_text().splitlines()
            if len(lines) >= 2:
                return lines[0]
        time.sleep(0.1)
    raise SystemExit('Chrome did not open its debugging port. Check CHROME_BIN and browser permissions.')


def prepare_source(directory):
    # UI and WebGL tests import individual modules. Reuse the stamped pages
    # and assets of the local package, replacing its bundles with source.
    source = directory / 'source'
    (directory / 'local').rename(source)
    for script in SITE.rglob('*.js'):
        if SITE / 'entry' in script.parents or script.parent == SITE / 'vendor' or script.is_symlink():
            continue
        target = source / script.relative_to(SITE)
        target.parent.mkdir(parents=True, exist_ok=True)
        copy2(script, target)


def run_checks(directory, browser, source_url):
    candidates = ('google-chrome', 'chromium', 'chromium-browser',
                  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    if os.environ.get('CHROME_BIN'):
        candidates = (os.environ['CHROME_BIN'],)
    chrome = next(filter(None, map(which, candidates)), None)
    if not chrome:
        raise SystemExit('Set CHROME_BIN to a Chrome or Chromium executable with WebGL 2.')
    suites = ('release', 'webgl', 'ui') if browser == 'all' else (browser,)
    if browser != 'release':
        prepare_source(directory)
    handler = partial(TestHandler, directory=directory)
    with tempfile.TemporaryDirectory() as temp, PreviewServer(('127.0.0.1', 0), handler) as server:
        server.loaded = set()
        base = f'http://127.0.0.1:{server.server_port}/'
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        args = [chrome, '--headless=new', '--no-first-run', '--no-default-browser-check',
                '--disable-background-networking', '--disable-component-update',
                '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
                '--remote-debugging-port=0', f'--user-data-dir={temp}', 'about:blank']
        if os.environ.get('CHROME_SWIFTSHADER') == '1':
            # GPU-less runners still need a real WebGL 2 context for the packaged viewer.
            args[1:1] = ['--use-gl=angle', '--use-angle=swiftshader']
        with subprocess.Popen(args, stderr=subprocess.DEVNULL) as process:
            thread.start()
            try:
                port = chrome_port(process, Path(temp))
                for suite in suites:
                    mount = 'release/' if suite == 'release' else 'source/'
                    print(f'Running {suite} on {base}{mount}', flush=True)
                    name = 'browser' if suite == 'ui' else suite
                    command = ['node', Path(__file__).with_name(f'check-{name}.mjs'), base + mount]
                    if suite == 'release':
                        command.append(source_url)
                    subprocess.run(command,
                                   env=dict(os.environ, CHROME_DEBUG_PORT=port), timeout=600, check=True)
                    if suite == 'release':
                        for name in ('app.js', 'meteor/meteor-worker.js', 'sky/panorama-worker.js',
                                     'vendor/meteor-flight.wasm', 'vendor/panorama.wasm',
                                     'vendor/stellarium-web-engine.wasm'):
                            assert '/' + mount + name in server.loaded, f'Packaged viewer missed {name}'
            finally:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                server.shutdown()
                thread.join()
