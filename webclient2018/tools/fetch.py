import hashlib
import json
import os
import sys
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sha(path, algo):
    h = hashlib.new(algo)
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    ref = json.load(open(os.path.join(ROOT, 'reference', 'apk.json')))
    vendor = os.path.join(ROOT, 'vendor')
    os.makedirs(vendor, exist_ok=True)
    apk = os.path.join(vendor, 'roblox.apk')
    if len(sys.argv) > 1:
        apk = sys.argv[1]
    if not os.path.exists(apk) or sha(apk, 'sha1') != ref['sha1']:
        print(f'downloading {ref["url"]}')
        tmp = apk + '.part'
        urllib.request.urlretrieve(ref['url'], tmp)
        if sha(tmp, 'sha1') != ref['sha1']:
            os.remove(tmp)
            sys.exit('APK checksum mismatch')
        os.replace(tmp, apk)
    with zipfile.ZipFile(apk) as z:
        for member, digest in ref['members'].items():
            dest = os.path.join(vendor, member)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(member) as src, open(dest, 'wb') as out:
                while True:
                    chunk = src.read(1 << 20)
                    if not chunk:
                        break
                    out.write(chunk)
            if digest and sha(dest, 'sha256') != digest:
                sys.exit(f'{member} checksum mismatch')
            print(f'extracted {member}')


if __name__ == '__main__':
    main()
