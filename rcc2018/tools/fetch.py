import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REF = os.path.join(ROOT, 'reference', 'package.json')
VENDOR = os.path.join(ROOT, 'vendor')


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'rcc2018-fetch'})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


def under(root, rel):
    parts = rel.replace('\\', '/').split('/')
    if not rel or rel.startswith('/') or any(p in ('', '.', '..') for p in parts):
        raise ValueError(rel)
    path = os.path.join(root, *parts)
    if not os.path.abspath(path).startswith(os.path.abspath(root) + os.sep):
        raise ValueError(rel)
    return path


def fetch_file(base, entry, dest, pin):
    path = under(dest, entry['path'])
    if os.path.exists(path) and pin and hashlib.sha256(open(path, 'rb').read()).hexdigest() == entry['sha256']:
        return entry
    data = get(base + urllib.parse.quote(urllib.parse.unquote(entry['source']), safe='/'))
    digest = hashlib.sha256(data).hexdigest()
    if pin and digest != entry['sha256']:
        raise ValueError(f"{entry['path']}: sha256 {digest} != {entry['sha256']}")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    return dict(entry, sha256=digest, size=len(data))


def main():
    pin = '--update' not in sys.argv
    ref = json.load(open(REF))
    dest = os.path.join(VENDOR, 'RCCService')
    os.makedirs(dest, exist_ok=True)
    zpath = os.path.join(VENDOR, 'rcc.zip')
    pkg = ref['package']
    if not (os.path.exists(zpath) and hashlib.sha256(open(zpath, 'rb').read()).hexdigest() == pkg['sha256']):
        data = get(ref['base'] + urllib.parse.quote(urllib.parse.unquote(pkg['source']), safe='/'))
        if hashlib.sha256(data).hexdigest() != pkg['sha256']:
            raise ValueError('RCCService package checksum mismatch')
        with open(zpath, 'wb') as f:
            f.write(data)
    with zipfile.ZipFile(zpath) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            path = under(dest, info.filename)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'wb') as f:
                f.write(z.read(info))
    with ThreadPoolExecutor(16) as ex:
        files = list(ex.map(lambda e: fetch_file(ref['base'], e, dest, pin), ref['files']))
    if not pin:
        ref['files'] = files
        with open(REF, 'w') as f:
            json.dump(ref, f, indent=1)
            f.write('\n')
    print(f'RCCService {pkg["version"]}: {len(files)} support files in {dest}')


main()
