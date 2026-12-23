import json
import os
import struct
from elftools.elf.elffile import ELFFile

BASE = 0x01000000
PATCHES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'reference', 'engine-patches.json')
IMPORT_BASE = 0x00001000
IMPORT_STRIDE = 8

R_ARM_ABS32 = 2
R_ARM_GLOB_DAT = 21
R_ARM_JUMP_SLOT = 22
R_ARM_RELATIVE = 23

DATA_IMPORT_SIZES = {
    '__sF': 0x400,
    '__stack_chk_guard': 0x10,
    '_ctype_': 0x200,
    '_tolower_tab_': 0x400,
    '_toupper_tab_': 0x400,
}


def align(x, a):
    return (x + a - 1) & ~(a - 1)


class Image:
    def __init__(self, path):
        self.path = path
        self.f = open(path, 'rb')
        self.elf = ELFFile(self.f)
        self.sections = {s.name: s for s in self.elf.iter_sections()}
        loads = [s for s in self.elf.iter_segments() if s['p_type'] == 'PT_LOAD']
        self.span = max(s['p_vaddr'] + s['p_memsz'] for s in loads)
        self.file_span = max(s['p_vaddr'] + s['p_filesz'] for s in loads)
        self.mem = bytearray(self.file_span)
        for s in loads:
            self.mem[s['p_vaddr']:s['p_vaddr'] + s['p_filesz']] = s.data()
        self.patch()
        self.text = self.sections['.text']
        self.text_lo = self.text['sh_addr']
        self.text_hi = self.text_lo + self.text['sh_size']
        self.plt = self.sections['.plt']
        self.plt_lo = self.plt['sh_addr']
        self.plt_hi = self.plt_lo + self.plt['sh_size']
        ex = self.sections['.ARM.exidx']
        self.exidx_range = (ex['sh_addr'], ex['sh_size'])
        self.dynsym = list(self.sections['.dynsym'].iter_symbols())
        self.imports = []
        self.import_index = {}
        self.data_imports = {}
        data_at = align(BASE + self.span, 0x1000)
        for i, s in enumerate(self.dynsym):
            if s['st_shndx'] == 'SHN_UNDEF' and s.name:
                if s.name in DATA_IMPORT_SIZES:
                    self.data_imports[s.name] = data_at
                    data_at += DATA_IMPORT_SIZES[s.name]
                else:
                    self.import_index[s.name] = len(self.imports)
                    self.imports.append(s.name)
        self.data_end = align(data_at, 0x1000)
        self.exports = {s.name: s['st_value'] for s in self.dynsym
                        if s['st_shndx'] != 'SHN_UNDEF' and s.name and s['st_info']['type'] == 'STT_FUNC'}
        self.plt_slots = {}
        self.relocate()
        self.init_list = self.init_array()
        self.exidx_list = self.exidx_starts()

    def patch(self):
        with open(PATCHES) as f:
            patches = json.load(f)
        for p in patches:
            at, old, new = int(p['address'], 16), bytes.fromhex(p['from']), bytes.fromhex(p['to'])
            if len(old) != len(new) or self.mem[at:at + len(old)] != old:
                raise SystemExit(f'engine patch at {p["address"]} does not match the library')
            self.mem[at:at + len(new)] = new

    def __getstate__(self):
        d = dict(self.__dict__)
        for k in ('f', 'elf', 'sections', 'dynsym', 'plt', 'text'):
            d.pop(k, None)
        return d

    def import_addr(self, name):
        return IMPORT_BASE + IMPORT_STRIDE * self.import_index[name]

    def symbol_value(self, sym):
        if sym['st_shndx'] == 'SHN_UNDEF':
            if sym.name in self.data_imports:
                return self.data_imports[sym.name]
            if sym.name in self.import_index:
                return self.import_addr(sym.name)
            return 0
        return BASE + sym['st_value']

    def u32(self, a):
        return struct.unpack_from('<I', self.mem, a)[0]

    def u16(self, a):
        return struct.unpack_from('<H', self.mem, a)[0]

    def put32(self, a, v):
        struct.pack_into('<I', self.mem, a, v & 0xffffffff)

    def relocate(self):
        self.code_pointers = set()
        self.got_import = {}
        self.got_local = {}
        for name in ('.rel.dyn', '.rel.plt'):
            sec = self.sections[name]
            for r in sec.iter_relocations():
                t = r['r_info_type']
                off = r['r_offset']
                if off + 4 > len(self.mem):
                    continue
                if t == R_ARM_RELATIVE:
                    v = self.u32(off)
                    if self.text_lo <= (v & ~1) < self.text_hi or self.plt_lo <= (v & ~1) < self.plt_hi:
                        self.code_pointers.add(v)
                    self.put32(off, v + BASE)
                elif t in (R_ARM_GLOB_DAT, R_ARM_JUMP_SLOT, R_ARM_ABS32):
                    sym = self.dynsym[r['r_info_sym']]
                    s = self.symbol_value(sym)
                    if sym['st_shndx'] == 'SHN_UNDEF' and sym.name in self.import_index:
                        self.got_import[off] = sym.name
                    elif sym['st_shndx'] != 'SHN_UNDEF' and sym['st_info']['type'] == 'STT_FUNC':
                        self.code_pointers.add(sym['st_value'])
                        if t != R_ARM_ABS32:
                            self.got_local[off] = sym['st_value']
                    if t == R_ARM_ABS32:
                        self.put32(off, self.u32(off) + s)
                    else:
                        self.put32(off, s)
                else:
                    raise ValueError(f'relocation type {t} at {off:#x}')

    def plt_target(self, addr):
        if addr in self.plt_slots:
            return self.plt_slots[addr]
        if not addr & 3 and self.text_lo <= addr < self.text_hi and self.u32(addr) == 0xe59fc000 and self.u32(addr + 4) == 0xe08ff00c:
            dest = (addr + 12 + self.u32(addr + 8)) & 0xffffffff
            inner = self.plt_target(dest) if dest != addr else None
            self.plt_slots[addr] = inner if inner is not None else dest
            return self.plt_slots[addr]
        if not (self.plt_lo <= addr < self.plt_hi):
            return None
        w = [self.u32(addr + 4 * i) for i in range(3)]
        if (w[0] & 0xfffff000) != 0xe28fc000 or (w[1] & 0xfffff000) != 0xe28cc000 or (w[2] & 0xfffff000) != 0xe5bcf000:
            return None
        def rot(ins):
            imm = ins & 0xff
            r = ((ins >> 8) & 0xf) * 2
            return ((imm >> r) | (imm << (32 - r))) & 0xffffffff
        got = (addr + 8 + rot(w[0]) + rot(w[1]) + (w[2] & 0xfff)) & 0xffffffff
        target = self.got_import.get(got)
        if target is None and got in self.got_local:
            target = self.got_local[got]
        self.plt_slots[addr] = target
        return target

    def exidx_starts(self):
        sec = self.sections['.ARM.exidx']
        lo = sec['sh_addr']
        data = sec.data()
        out = []
        for i in range(0, len(data), 8):
            w = struct.unpack_from('<I', data, i)[0]
            off = w & 0x7fffffff
            if off & 0x40000000:
                off -= 0x80000000
            out.append((lo + i + off) & 0xffffffff)
        return out

    def prel31(self, a):
        off = self.u32(a) & 0x7fffffff
        if off & 0x40000000:
            off -= 0x80000000
        return (a + off) & 0xffffffff

    def uleb(self, p):
        v = s = 0
        while True:
            b = self.mem[p]
            p += 1
            v |= (b & 0x7f) << s
            s += 7
            if not b & 0x80:
                return v, p

    def sleb(self, p):
        v = s = 0
        while True:
            b = self.mem[p]
            p += 1
            v |= (b & 0x7f) << s
            s += 7
            if not b & 0x80:
                if b & 0x40:
                    v -= 1 << s
                return v, p

    def encoded(self, enc, p):
        if enc == 0xff:
            return None, p
        start = p
        fmt = enc & 0x0f
        if fmt == 0x00 or fmt == 0x03 or fmt == 0x0b:
            v = self.u32(p)
            if fmt == 0x0b and v & 0x80000000:
                v -= 1 << 32
            p += 4
        elif fmt == 0x01:
            v, p = self.uleb(p)
        elif fmt == 0x09:
            v, p = self.sleb(p)
        elif fmt == 0x02:
            v = self.u16(p)
            p += 2
        elif fmt == 0x0a:
            v = struct.unpack_from('<h', self.mem, p)[0]
            p += 2
        else:
            raise ValueError(f'encoding {enc:#x}')
        if enc & 0x70 == 0x10:
            v += start
        return v, p

    def landing_pads(self):
        sec = self.sections['.ARM.exidx']
        lo = sec['sh_addr']
        out = {}
        for i in range(0, sec['sh_size'], 8):
            fn = self.prel31(lo + i)
            w = self.u32(lo + i + 4)
            if w == 1 or w & 0x80000000:
                continue
            tab = self.prel31(lo + i + 4)
            if tab + 8 > len(self.mem) or self.u32(tab) & 0x80000000:
                continue
            extra = self.u32(tab + 4) >> 24
            p = tab + 8 + 4 * extra
            try:
                lpenc = self.mem[p]
                p += 1
                lpstart, p = self.encoded(lpenc, p)
                if lpstart is None:
                    lpstart = fn
                ttenc = self.mem[p]
                p += 1
                if ttenc != 0xff:
                    _, p = self.uleb(p)
                csenc = self.mem[p]
                p += 1
                n, p = self.uleb(p)
                end = p + n
                pads = set()
                while p < end:
                    _, p = self.encoded(csenc & 0x0f, p)
                    _, p = self.encoded(csenc & 0x0f, p)
                    lp, p = self.encoded(csenc & 0x0f, p)
                    _, p = self.uleb(p)
                    if lp:
                        pads.add((lpstart + lp) & ~1)
            except (ValueError, IndexError, struct.error):
                continue
            if pads:
                out[fn] = pads
        return out

    def init_array(self):
        sec = self.sections['.init_array']
        a = sec['sh_addr']
        return [self.u32(a + 4 * i) - BASE for i in range(sec['sh_size'] // 4)]

    def image_bytes(self):
        return bytes(self.mem)
