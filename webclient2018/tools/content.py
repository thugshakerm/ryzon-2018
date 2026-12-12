import json
import os
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def git(repo, *args):
    return subprocess.run(['git', '-C', repo, *args], check=True, capture_output=True).stdout


def write_manifest(out):
    entries = []

    def walk(d, rel):
        for name in sorted(os.listdir(d)):
            p = os.path.join(d, name)
            r = f'{rel}/{name}' if rel else name
            if os.path.isdir(p):
                entries.append([r, 0, True])
                walk(p, r)
            else:
                entries.append([r, os.path.getsize(p), False])

    walk(out, '')
    with open(os.path.join(os.path.dirname(out), 'content.json'), 'w') as f:
        json.dump(entries, f, separators=(',', ':'))


RCC_CONTENT = os.path.join(os.path.dirname(ROOT), 'rcc2018', 'vendor', 'RCCService', 'content')
RCC_FILL = ('textures', 'sky', 'sounds', 'particles', 'avatar')


def fill_from_rcc(out):
    filled = 0
    if not os.path.isdir(RCC_CONTENT):
        return filled
    for top in RCC_FILL:
        base = os.path.join(RCC_CONTENT, top)
        for d, _, names in os.walk(base):
            for name in names:
                rel = os.path.relpath(os.path.join(d, name), RCC_CONTENT)
                dest = os.path.join(out, 'content', rel)
                if os.path.exists(dest):
                    continue
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                shutil.copyfile(os.path.join(d, name), dest)
                filled += 1
    return filled


def main():
    ref = json.load(open(os.path.join(ROOT, 'reference', 'corescripts.json')))
    vendor = os.path.join(ROOT, 'vendor')
    repo = os.path.join(vendor, 'core-scripts')
    if not os.path.isdir(os.path.join(repo, '.git')):
        subprocess.run(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', ref['repo'], repo], check=True)
    out = os.path.join(ROOT, 'out', 'content')
    if os.path.isdir(out):
        shutil.rmtree(out)
    obb = os.path.join(vendor, 'assets', 'main.1.com.roblox.client.obb')
    with zipfile.ZipFile(obb) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            name = info.filename
            if '..' in name.split('/') or name.startswith('/'):
                continue
            dest = os.path.join(out, name)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(info) as src, open(dest, 'wb') as f:
                shutil.copyfileobj(src, f)
    replaced = added = 0
    files = git(repo, 'ls-tree', '-r', '--name-only', ref['commit']).decode().splitlines()
    for path in files:
        for prefix, target in ref['map'].items():
            if path.startswith(prefix):
                rel = path[len(prefix):]
                dest = os.path.join(out, target, rel)
                if os.path.exists(dest):
                    replaced += 1
                else:
                    added += 1
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, 'wb') as f:
                    f.write(git(repo, 'show', f'{ref["commit"]}:{path}'))
    filled = fill_from_rcc(out)
    write_manifest(out)
    print(f'content in {out}: {replaced} scripts replaced, {added} added from the desktop CoreScripts {ref["commit"]}, {filled} files filled from the RCC')


if __name__ == '__main__':
    if sys.argv[1:] == ['--manifest']:
        write_manifest(os.path.join(ROOT, 'out', 'content'))
    else:
        main()
