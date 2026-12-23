import re
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
ENTRY = struct.Struct('<64s16sIIII')
FLAVOR = 64


def read_pack(path):
    data = path.read_bytes()
    if data[:4] != b'RBXS':
        raise SystemExit(f'{path} is not a shader pack')
    flavors, count = struct.unpack_from('<HH', data, 8)
    head = data[:16 + FLAVOR * flavors]
    entries = []
    for i in range(count):
        name, digest, offset, size, stage, flavor = ENTRY.unpack_from(data, len(head) + i * ENTRY.size)
        entries.append((name.rstrip(b'\0').decode(), digest, data[offset:offset + size], stage, flavor))
    return head, entries


def write_pack(path, head, entries):
    head = bytearray(head)
    struct.pack_into('<H', head, 10, len(entries))
    offset = len(head) + ENTRY.size * len(entries)
    table = []
    for name, digest, source, stage, flavor in entries:
        table.append(ENTRY.pack(name.encode(), digest, offset, len(source), stage, flavor))
        offset += len(source)
    path.write_bytes(bytes(head) + b''.join(table) + b''.join(e[2] for e in entries))


def desktop(source, version):
    text = source.decode('latin1')
    text = re.sub(r'#version [^\n]*', f'#version {version}', text, count=1)
    text = re.sub(r'^#extension [^\n]*\n', '', text, flags=re.M)
    text = re.sub(r'^\s*precision \w+ \w+;\n', '', text, flags=re.M)
    text = re.sub(r'\b(highp|mediump|lowp) ', '', text)
    text = re.sub(r'texture2DLodEXT|texture2DLodARB', 'texture2DLod', text)
    outputs = len(re.findall(r'^layout\(location = \d+\) out ', text, flags=re.M))
    if outputs > 1:
        text = re.sub(r'(#version [^\n]*\n)', r'\1#extension GL_ARB_explicit_attrib_location : require\n', text, count=1)
        text = re.sub(r'^layout\(location = \d+\) in ', 'in ', text, flags=re.M)
    else:
        text = re.sub(r'^layout\(location = \d+\) (in|out) ', r'\1 ', text, flags=re.M)
    return text.encode('latin1')


def main():
    if len(sys.argv) != 2:
        raise SystemExit('usage: shaders.py <folder with the 2.366 client shader packs>')
    source = Path(sys.argv[1])
    target = HERE / 'vendor' / 'RCCService' / 'shaders'
    for mobile, pack, version in (('shaders_glsles3.pack', 'shaders_glsl3.pack', 150), ('shaders_glsles.pack', 'shaders_glsl.pack', 120)):
        head, entries = read_pack(source / mobile)
        converted = [(n, d, desktop(s, version), stage, flavor) for n, d, s, stage, flavor in entries]
        write_pack(target / pack, head, converted)
        print(f'{pack}: {len(converted)} shaders')


main()
