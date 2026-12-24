import base64
import os
import re
import struct
import subprocess
import sys
import zipfile

from models import LOCAL, PREFIX, localize

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = os.path.join(ROOT, 'vendor', 'RCCService', 'RCCService.exe')
ZIP = os.path.join(ROOT, 'vendor', 'rcc.zip')
TRUSTED = (b'robloxlabs.com', b'.robloxlabs.com')
BLOB = re.compile(rb'BgIAAACkAABSU0Ex[A-Za-z0-9+/=]+')
CODE = (
    (bytes.fromhex('83ec14803d848e4201007412b001'), bytes.fromhex('83ec14803d848e4201009090b001')),
)

SCRIPTS = os.path.join(ROOT, 'vendor', 'RCCService', 'internalscripts', 'thumbnails')
CLICK = 'return game:GetService("ThumbnailGenerator"):Click('
CAMERAS = {
    'Closeup.lua': '''if player.Character and player.Character:FindFirstChild("ThumbnailCamera") then
	workspace.CurrentCamera = player.Character.ThumbnailCamera
end
''',
}


def public_numbers(pem_path):
    out = subprocess.run(['openssl', 'pkey', '-in', pem_path, '-noout', '-text'], capture_output=True, text=True, check=True).stdout
    hexes = re.search(r'modulus:\s*([\s0-9a-f:]+)publicExponent', out, re.S).group(1)
    n = int(re.sub(r'[\s:]', '', hexes), 16)
    e = int(re.search(r'publicExponent: (\d+)', out).group(1))
    return n, e


def blob(n, e):
    bits = n.bit_length()
    bits = (bits + 7) // 8 * 8
    return struct.pack('<BBHI4sII', 6, 2, 0, 0xa400, b'RSA1', bits, e) + n.to_bytes(bits // 8, 'little')


def replace_string(data, old, new):
    needle = b'\0' + old + b'\0'
    at = data.find(needle)
    if at < 0 or data.find(needle, at + 1) >= 0:
        raise SystemExit(f'expected one {old!r} in RCCService.exe')
    data[at + 1:at + 1 + len(old)] = new.ljust(len(old), b'\0')


def replace_code(data, old, new):
    at = data.find(old)
    if at < 0 or data.find(old, at + 1) >= 0:
        raise SystemExit(f'expected one {old.hex()} in RCCService.exe')
    data[at:at + len(old)] = new


def set_cameras():
    for name, camera in CAMERAS.items():
        path = os.path.join(SCRIPTS, name)
        with open(path, encoding='latin1', newline='') as f:
            text = f.read()
        if camera in text:
            continue
        if text.count(CLICK) != 1:
            raise SystemExit(f'expected one render call in {name}')
        with open(path, 'w', encoding='latin1', newline='') as f:
            f.write(text.replace(CLICK, camera + CLICK))


def own_assets():
    count = 0
    for name in sorted(os.listdir(SCRIPTS)):
        path = os.path.join(SCRIPTS, name)
        with open(path, 'rb') as f:
            old = f.read()
        new, found = PREFIX.subn(LOCAL, old)
        if found:
            with open(path, 'wb') as f:
                f.write(new)
            count += found
    return count


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: patch.py <keys dir> <site domain>')
    keys_dir, domain = sys.argv[1], sys.argv[2].lower().encode()
    if len(domain) > len(TRUSTED[0]) or not re.fullmatch(rb'[a-z0-9.-]+', domain):
        raise SystemExit(f'the site domain must be at most {len(TRUSTED[0])} characters of a-z, 0-9, . and -')
    with zipfile.ZipFile(ZIP) as z:
        data = bytearray(z.read('RCCService.exe'))
    by_bits = {}
    for name in ('rbxsig.pem', 'rbxsig2.pem'):
        n, e = public_numbers(os.path.join(keys_dir, name))
        b = base64.b64encode(blob(n, e))
        by_bits[len(b)] = b
    count = 0
    for m in list(BLOB.finditer(bytes(data))):
        new = by_bits.get(len(m.group()))
        if new is None:
            raise SystemExit(f'no site key matches the {len(m.group())}-byte key at {m.start():#x}')
        data[m.start():m.end()] = new
        count += 1
    if count != 2:
        raise SystemExit(f'expected 2 keys in RCCService.exe, found {count}')
    replace_string(data, TRUSTED[0], domain)
    replace_string(data, TRUSTED[1], b'.' + domain)
    for old, new in CODE:
        replace_code(data, old, new)
    open(EXE, 'wb').write(data)
    set_cameras()
    print(f'{own_assets()} poses load from this site')
    print(f'{localize(os.path.join(ROOT, "vendor", "RCCService", "content"))} body models load from this site')
    print(f'RCCService.exe: {count} keys replaced, {domain.decode()} trusted')


main()
