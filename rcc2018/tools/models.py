import os
import re
import struct

HEADER = b'<roblox!\x89\xff\r\n\x1a\n'
PREFIX = re.compile(rb'https?://(?:(?:www|assetgame)\.)?roblox\.com/+asset/?\?id=(?=\d)', re.I)
LOCAL = b'rbxassetid://'
STRINGS = 1


def length(data, at, value):
    if value == 15:
        while True:
            value += data[at]
            at += 1
            if data[at - 1] != 255:
                break
    return value, at


def lz4(data):
    out = bytearray()
    at = 0
    while at < len(data):
        token = data[at]
        literal, at = length(data, at + 1, token >> 4)
        out += data[at:at + literal]
        at += literal
        if at >= len(data):
            break
        offset = data[at] | data[at + 1] << 8
        match, at = length(data, at + 2, token & 15)
        for _ in range(match + 4):
            out.append(out[-offset])
    return bytes(out)


def strings(data):
    at = 8 + struct.unpack_from('<I', data, 4)[0]
    if data[at] != STRINGS:
        return data
    out = [data[:at + 1]]
    at += 1
    while at < len(data):
        size = struct.unpack_from('<I', data, at)[0]
        value = PREFIX.sub(LOCAL, data[at + 4:at + 4 + size])
        out.append(struct.pack('<I', len(value)) + value)
        at += 4 + size
    return b''.join(out)


def model(data):
    if not data.startswith(HEADER):
        return PREFIX.sub(LOCAL, data)
    out = [data[:32]]
    at = 32
    while at < len(data):
        name = data[at:at + 4]
        packed, size = struct.unpack_from('<II', data, at + 4)
        end = at + 16 + (packed or size)
        body = lz4(data[at + 16:end]) if packed else data[at + 16:end]
        if len(body) != size:
            raise SystemExit('a body model could not be read')
        if name == b'PROP':
            body = strings(body)
        out.append(name + struct.pack('<III', 0, len(body), 0) + body)
        at = end
        if name == b'END\0':
            break
    return b''.join(out)


def localize(content):
    count = 0
    for folder in ('avatar', 'fonts'):
        for base, _, files in os.walk(os.path.join(content, folder)):
            for name in files:
                if not name.endswith(('.rbxm', '.rbxmx')):
                    continue
                path = os.path.join(base, name)
                with open(path, 'rb') as f:
                    old = f.read()
                new = model(old)
                if new != old and b'rbxassetid://' in new:
                    with open(path, 'wb') as f:
                        f.write(new)
                    count += 1
    return count
