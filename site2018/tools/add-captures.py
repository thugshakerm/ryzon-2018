import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'https://archive.hamblo.xyz/Unsorted/2017%20cache/'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(args, tries=5):
    for attempt in range(tries):
        try:
            return subprocess.run(args, check=True, stdout=subprocess.PIPE).stdout
        except subprocess.CalledProcessError:
            if attempt == tries - 1:
                raise
            time.sleep(2 * attempt + 1)


def get(url, compressed=False):
    args = ['curl', '-sS', '-f', '-m', '40', url]
    if compressed:
        args.insert(1, '--compressed')
    return run(args)


def page(source):
    crawl = re.fullmatch(r'commoncrawl:(\S+?)#(\d+)\+(\d+)', source)
    if not crawl:
        url = source if source.startswith('https://') else BASE + source
        body = get(url)
        if b'/cdn-cgi/l/email-protection' in body:
            body = re.sub(rb'(email-protection#|data-cfemail=")[0-9a-f]+', rb'\1', body)
        return url, (re.search(r'/(20\d\d)/', url) or [0, '2017'])[1], body
    file, start, length = crawl[1], int(crawl[2]), int(crawl[3])
    args = ['curl', '-sS', '-f', '-m', '60', '-r', f'{start}-{start + length - 1}', f'https://data.commoncrawl.org/{file}']
    record = gzip.decompress(run(args))
    date = re.search(rb'WARC-Date: (\d{4}-\d\d-\d\d)', record)[1].decode()
    return source, date, record.split(b'\r\n\r\n', 2)[2].strip()


def bundle(address):
    try:
        return run(['curl', '-sS', '-f', '--compressed', '-m', '40', address], 1)
    except subprocess.CalledProcessError:
        return None


def load(name):
    with open(os.path.join(ROOT, 'reference', name)) as f:
        return json.load(f)


def store(name, value):
    with open(os.path.join(ROOT, 'reference', name), 'w') as f:
        f.write(json.dumps(value, indent=2, ensure_ascii=False) + '\n')


def main():
    wanted = json.loads(sys.argv[1])
    captures = load('captures.json')
    bundles = load('bundles.json')
    known = {b['name'] for b in bundles}
    for ident, file in wanted.items():
        url, date, body = page(file)
        path = os.path.join(ROOT, 'vendor', 'captures', f'{ident}.html')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(body)
        html = body.decode('utf8', 'replace')
        name = re.search(r'data-internal-page-name=["\']?([A-Za-z]*)', html)
        entry = {'id': ident, 'pageName': name.group(1) if name else '', 'captured': date, 'source': url, 'sha256': digest(body), 'size': len(body)}
        captures = [c for c in captures if c['id'] != ident] + [entry]
        found = [('js', n, f'https://js.rbxcdn.com/{n}.js{ext}') for n, ext in re.findall(r'js\.rbxcdn\.com/([0-9a-f]{64}|[0-9a-f]{32})\.js(\.gzip)?', html)]
        found += [('css', f'{n}_m.css', f'https://static.rbxcdn.com/css/{n}_m.css/fetch') for n in re.findall(r'static\.rbxcdn\.com/css/((?:page|leanbase|MainCSS)___[0-9a-f]{32})_m\.css/fetch', html)]
        found += [('css', f'{n}.css', f'https://static.rbxcdn.com/css/{n}.css/fetch') for n in re.findall(r'static\.rbxcdn\.com/css/([0-9a-f]{64})\.css/fetch', html)]
        found = list(dict.fromkeys(found))
        with ThreadPoolExecutor(8) as pool:
            fetched = dict(zip([f[2] for f in found if f[1] not in known], pool.map(bundle, [f[2] for f in found if f[1] not in known])))
        for kind, name, address in found:
            if name in known:
                for b in bundles:
                    if b['name'] == name and ident not in b['pages']:
                        b['pages'].append(ident)
                continue
            data = fetched[address]
            if data is None:
                print('missing', ident, kind, name)
                continue
            parts = address.split('/')
            target = os.path.join(ROOT, 'vendor', 'cdn', *parts[2:])
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, 'wb') as f:
                f.write(data)
            bundles.append({'kind': kind, 'name': name, 'url': address, 'sha256': digest(data), 'size': len(data), 'pages': [ident]})
            known.add(name)
        print(ident, entry['pageName'], len(body))
    store('captures.json', captures)
    store('bundles.json', bundles)


main()
