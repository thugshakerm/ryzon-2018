import hashlib
import io
import json
import os
import subprocess
import tarfile
import urllib.request
import sys
import time
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFLAGS = ['clang', '--target=wasm32', '-O2', '-ffreestanding', '-fno-builtin', '-ffp-contract=off', '-fno-strict-aliasing',
          '-mbulk-memory', '-matomics', '-mnontrapping-fptoint', '-msign-ext', '-msimd128',
          '-Wno-unused-label', '-Wno-unused-variable', '-Wno-unused-value', '-Wno-unused-but-set-variable',
          '-Wno-incompatible-library-redeclaration', '-Wno-builtin-requires-header']
RUNTIME = ['rt.c', 'fmt.c', 'heap.c', 'libc.c', 'neon.c', 'hostlibc.c', 'hostmisc.c', 'hostthread.c', 'hoststdio.c', 'vfs.c', 'net.c', 'hostzlib.c', 'hostwide.c', 'hostgl.c', 'hostfmod.c', 'jni.c', 'start.c']
LDFLAGS = ['wasm-ld', '--no-entry', '--stack-first', '-z', 'stack-size=1048576', '--initial-memory=268435456',
           '--max-memory=4294967296', '--shared-memory', '--import-memory', '--allow-undefined', '--gc-sections']


ZLIB = os.path.join(ROOT, 'vendor', 'zlib')


def fetch_zlib():
    ref = json.load(open(os.path.join(ROOT, 'reference', 'zlib.json')))
    if os.path.exists(os.path.join(ZLIB, 'zlib.h')):
        return ref
    for url in ref['urls']:
        try:
            data = urllib.request.urlopen(url, timeout=120).read()
        except OSError as e:
            print(f'{url}: {e}')
            continue
        if hashlib.sha256(data).hexdigest() == ref['sha256']:
            break
        print(f'{url}: the file does not match reference/zlib.json')
    else:
        raise SystemExit('zlib could not be downloaded')
    os.makedirs(ZLIB, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        prefix = f"zlib-{ref['version']}/"
        for m in tar.getmembers():
            if m.isfile() and m.name.startswith(prefix) and '/' not in m.name[len(prefix):]:
                with open(os.path.join(ZLIB, m.name[len(prefix):]), 'wb') as f:
                    f.write(tar.extractfile(m).read())
    return ref


def compile_one(src, obj, extra=()):
    if os.path.exists(obj) and os.path.getmtime(obj) >= os.path.getmtime(src) and os.path.getmtime(obj) >= newest_header:
        return obj, None
    r = subprocess.run(CFLAGS + list(extra) + ['-c', src, '-o', obj], capture_output=True, text=True)
    return obj, (r.stderr if r.returncode else None)


def main():
    global newest_header
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'out')
    jobs = int(os.environ.get('JOBS', '3'))
    obj_dir = os.path.join(out, 'obj')
    os.makedirs(obj_dir, exist_ok=True)
    rt = os.path.join(ROOT, 'runtime')
    newest_header = max(os.path.getmtime(os.path.join(rt, f)) for f in os.listdir(rt) if f.endswith('.h'))
    newest_header = max(newest_header, os.path.getmtime(os.path.join(out, 'gen', 'funcs.h')))
    zref = fetch_zlib()
    zflags = ['-DZ_SOLO', '-I' + ZLIB, '-Wno-deprecated-non-prototype']
    srcs = [(os.path.join(rt, f), zflags if f == 'hostzlib.c' else ()) for f in RUNTIME]
    srcs += [(os.path.join(ZLIB, f), zflags) for f in zref['sources']]
    gen = os.path.join(out, 'gen')
    srcs += [(os.path.join(gen, f), ()) for f in sorted(os.listdir(gen)) if f.endswith('.c')]
    t = time.time()
    objs = []
    failed = []
    with ThreadPoolExecutor(jobs) as ex:
        futs = []
        for s, extra in srcs:
            name = os.path.basename(os.path.dirname(s)) + '_' + os.path.basename(s)[:-2] + '.o'
            futs.append(ex.submit(compile_one, s, os.path.join(obj_dir, name), extra))
        for i, f in enumerate(futs):
            obj, err = f.result()
            objs.append(obj)
            if err:
                failed.append((obj, err))
                print(err[:4000], file=sys.stderr)
            if i % 20 == 0:
                print(f'compiled {i + 1}/{len(futs)} ({time.time() - t:.0f}s)', flush=True)
    if failed:
        sys.exit(f'{len(failed)} files failed')
    wasm = os.path.join(out, 'roblox.wasm')
    r = subprocess.run(LDFLAGS + objs + ['-o', wasm], capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr[:8000])
    print(f'linked {wasm} {os.path.getsize(wasm) / 1e6:.1f} MB ({time.time() - t:.0f}s)')


if __name__ == '__main__':
    main()
