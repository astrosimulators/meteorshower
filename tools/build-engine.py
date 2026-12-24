#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Build the viewer and its panorama and flight worker kernels."""

import argparse
import concurrent.futures
import hashlib
import os
from pathlib import Path
import subprocess

import build_record


ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / 'engine'
VENDOR = ROOT / 'site' / 'vendor'

# The pinned libwebp build only needs its decoder and generic DSP routines.
WEBP_DECODER_SOURCES = (
    'dec/alpha_dec.c',
    'dec/buffer_dec.c',
    'dec/frame_dec.c',
    'dec/idec_dec.c',
    'dec/io_dec.c',
    'dec/quant_dec.c',
    'dec/tree_dec.c',
    'dec/vp8_dec.c',
    'dec/vp8l_dec.c',
    'dec/webp_dec.c',
    'utils/bit_reader_utils.c',
    'utils/color_cache_utils.c',
    'utils/filters_utils.c',
    'utils/huffman_utils.c',
    'utils/quant_levels_dec_utils.c',
    'utils/random_utils.c',
    'utils/rescaler_utils.c',
    'utils/thread_utils.c',
    'utils/utils.c',
    'dsp/cpu.c',
    'dsp/dec_clip_tables.c',
    'dsp/alpha_processing.c',
    'dsp/dec.c',
    'dsp/filters.c',
    'dsp/lossless.c',
    'dsp/rescaler.c',
    'dsp/upsampling.c',
    'dsp/yuv.c',
)


def run(command):
    result = subprocess.run(command, cwd=ENGINE, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit(result.stdout + result.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work-dir', type=Path, default=ROOT / '.build')
    parser.add_argument('--no-version', action='store_true', help='Leave HTML URLs unchanged after linking')
    parser.add_argument('--jobs', type=int, default=min(8, os.cpu_count() or 1))
    args = parser.parse_args()
    compiler_id = subprocess.check_output(['emcc', '--version']).splitlines()[0]
    build = args.work_dir.resolve() / hashlib.sha256(compiler_id).hexdigest()[:12]
    build.mkdir(parents=True, exist_ok=True)
    VENDOR.mkdir(parents=True, exist_ok=True)
    (ENGINE / 'src/assets').mkdir(exist_ok=True)
    subprocess.run(['python3', './tools/make-assets.py'], cwd=ENGINE, check=True)

    inputs = build_record.inputs_digest()
    patterns = ['src/*.c', 'src/algos/*.c', 'src/modules/*.c',
                'src/utils/*.c', 'ext_src/erfa/*.c',
                'ext_src/json/*.c', 'ext_src/zlib/*.c', 'ext_src/inih/*.c',
                'ext_src/nanovg/*.c']
    sources = sorted({str(path.relative_to(ENGINE)) for pattern in patterns
                      for path in ENGINE.glob(pattern)})
    webp = [f'ext_src/webp/src/{source}' for source in WEBP_DECODER_SOURCES]
    sources.extend(webp)

    includes = ['src'] + [f'ext_src/{name}' for name in
                          ['erfa', 'json', 'uthash', 'stb', 'zlib', 'inih', 'nanovg', 'webp', 'webp/src']]
    flags = ['-O2', '-DNDEBUG', '-D_GNU_SOURCE', '-DGLES2=1',
             '-DHAVE_UNISTD_H', '-include', 'config.h']
    flags += [f'-I{path}' for path in includes]

    def compile_source(source):
        tag = hashlib.sha1(source.encode()).hexdigest()[:10]
        target = build / f'{Path(source).stem}-{tag}.o'
        dep = target.with_suffix('.d')
        if target.exists() and dep.exists():
            deps = dep.read_text().split(':', 1)[1].replace('\\\n', '').split()
            paths = [Path(__file__).resolve(), *(ENGINE / item for item in deps)]
            if all(path.exists() and path.stat().st_mtime <= target.stat().st_mtime for path in paths):
                return target
        run(['emcc', '-std=gnu11', *flags, '-Wno-initializer-overrides',
             '-MMD', '-MF', str(dep), '-c', source, '-o', str(target)])
        return target

    print(f'Building {len(sources)} Stellarium source files', flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as executor:
        objects = list(executor.map(compile_source, sources))

    runtime = ','.join(['GL', 'UTF8ToString', 'addFunction', 'ccall', 'cwrap', 'getValue',
                       'lengthBytesUTF8', 'setValue', 'stringToUTF8',
                       'writeArrayToMemory', 'HEAPF64'])
    link_flags = ['-O2', '-sMODULARIZE=1', '-sEXPORT_NAME=StelWebEngine', '-sALLOW_MEMORY_GROWTH=1',
                  '-sALLOW_TABLE_GROWTH=1', '-sMIN_WEBGL_VERSION=2', '-sMAX_WEBGL_VERSION=2',
                  '-sEXIT_RUNTIME=0', '-sEXPORTED_FUNCTIONS=_malloc,_free,_hip_register,_galactic_register',
                  f'-sEXPORTED_RUNTIME_METHODS={runtime}', '-sFILESYSTEM=0']
    for script in ['pre', 'obj', 'canvas']:
        link_flags.extend(['--pre-js', f'src/js/{script}.js'])
    run(['emcc', *[str(obj) for obj in objects], *link_flags,
         '-o', str(VENDOR / 'stellarium-web-engine.js')])
    # Reuse the exact decoder objects from the viewer. The lighting atlas
    # stores independent data in the alpha channel, so canvas conversion
    # and premultiplied color would corrupt it.
    decoder = [obj for src, obj in zip(sources, objects) if src in webp]
    run(['emcc', *map(str, decoder), '-O2', '--no-entry', '-sSTANDALONE_WASM=1',
         '-sINITIAL_MEMORY=5242880', '-sSTACK_SIZE=131072', '-sMALLOC=emmalloc',
         '-sEXPORTED_FUNCTIONS=_malloc,_free,_WebPDecodeRGBAInto,_WebPGetInfo',
         '-o', str(VENDOR / 'panorama.wasm')])
    # The solver is independent of the viewer. Every flight worker owns
    # a small instance with a stack and a growable recording buffer.
    run(['emcc', '-Isrc', '-std=gnu11', '-O3', '-ffp-contract=off', '--no-entry',
         '-sSTANDALONE_WASM=1', '-sALLOW_MEMORY_GROWTH=1', '-sINITIAL_MEMORY=262144',
         '-sSTACK_SIZE=32768', '-Wl,--export=__heap_base', str(ROOT / 'physics/flight.c'),
         '-o', str(VENDOR / 'meteor-flight.wasm')])
    build_record.record_build(inputs)
    if not args.no_version:
        subprocess.run(['python3', str(ROOT / 'tools' / 'package-site.py'), '--stamp'], check=True)
    print(f'WebAssembly ready in {VENDOR}', flush=True)


if __name__ == '__main__':
    main()
