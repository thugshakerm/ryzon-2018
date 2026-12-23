import collections
import multiprocessing
import os
import random
import re
import struct
import subprocess
import sys

from capstone import Cs, CS_ARCH_ARM, CS_MODE_ARM, CS_MODE_THUMB
from capstone import arm as A
from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_THUMB
from unicorn import arm_const as U

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'out')
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from elfimage import BASE
from emit import FnEmitter
from recomp import Function, Insn, is_pc_write

REGION = 0x30000000
REGION_LEN = 0x2000
CODE = 0x00e00000
SENTINEL = 0x00f00000
SKIP = re.compile(r'^(b|bl|blx|bx|cb|cbz|cbnz|tbb|tbh|it|svc|bkpt|udf|nop|hint|dmb|dsb|isb|pld|pli|clrex|cps|setend|msr|mrs|mrc|mcr|mrrc|mcrr|cdp|ldc|stc|vmrs|vmsr|ldrex|strex|wfe|wfi|sev|yield|rfe|srs|smc|hvc|dbg|swp|bxj|trap)')
COND = re.compile(r'^(v?[a-z0-9]+?)(eq|ne|hs|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)(\.|$)')
CORE = [U.UC_ARM_REG_R0 + i for i in range(13)] + [U.UC_ARM_REG_SP, U.UC_ARM_REG_LR]


def shape(mnem, ops):
    s = re.sub(r'#-?(0x[0-9a-f]+|\d+)', '#', ops)
    s = re.sub(r'\b(r\d+|sb|sl|fp|ip|lr)\b', 'r', s)
    s = re.sub(r'\bs\d+', 's', s)
    s = re.sub(r'\bd\d+', 'd', s)
    s = re.sub(r'\bq\d+', 'q', s)
    s = re.sub(r'\{(r, )+r\}', '{r}', s)
    return mnem, s


def scan(args):
    chunk, path = args
    data = open(path, 'rb').read()
    thumb = Cs(CS_ARCH_ARM, CS_MODE_THUMB)
    arm = Cs(CS_ARCH_ARM, CS_MODE_ARM)
    found = {}
    for lo, hi, t in chunk:
        for addr, size, mnem, ops in (thumb if t else arm).disasm_lite(data[lo:hi], lo):
            if SKIP.match(mnem) or 'pc' in ops or not t and data[addr + 3] >> 4 != 14 and data[addr + 3] >> 4 != 15:
                continue
            k = (t,) + shape(mnem, ops)
            got = found.setdefault(k, [0, {}])
            got[0] += 1
            if len(got[1]) < 12:
                got[1][data[addr:addr + size]] = f'{mnem} {ops}'
    return found


def collect(path):
    entries = []
    for line in open(os.path.join(OUT, 'modes.txt')):
        a, t = line.split()
        entries.append((int(a, 16), t == '1'))
    entries.sort()
    spans = [(a, min(b, a + 0x4000), t) for (a, t), (b, _) in zip(entries, entries[1:])]
    n = 4
    total = {}
    with multiprocessing.Pool(n) as pool:
        for part in pool.imap_unordered(scan, [(spans[i::n], path) for i in range(n)]):
            for k, (count, ex) in part.items():
                got = total.setdefault(k, [0, {}])
                got[0] += count
                got[1].update(ex)
    return total


class Stub:
    im = None
    entries = {}


def build(tests):
    work = os.path.join(OUT, 'insntest')
    os.makedirs(work, exist_ok=True)
    md = {True: Cs(CS_ARCH_ARM, CS_MODE_THUMB), False: Cs(CS_ARCH_ARM, CS_MODE_ARM)}
    for m in md.values():
        m.detail = True
    body = []
    kept = []
    unsupported = collections.Counter()
    for t, code, text, count in tests:
        raw = code + (b'\x70\x47' if t else b'\x1e\xff\x2f\xe1')
        ins = [Insn(i, t) for i in md[t].disasm(raw, 0)]
        if len(ins) != 2 or is_pc_write(ins[0]):
            continue
        ins[0].cc = A.ARM_CC_AL
        i = len(kept)
        fn = Function(i, t, 0, 0)
        for x in ins:
            x.addr = i if x is ins[0] else i + ins[0].size
            fn.insns[x.addr] = x
        e = FnEmitter(Stub, fn, {})
        src = e.emit()
        if e.unsupported:
            unsupported[text] += count
            continue
        body.append(src)
        kept.append((t, code, text, count, ins[0]))
    with open(os.path.join(work, 'fns.c'), 'w') as f:
        f.write('#include "../../runtime/cpu.h"\n#include "../../runtime/neon.h"\n')
        f.write('\n'.join(body))
        f.write('\ntypedef struct { uint32_t addr; GuestFn fn; } Entry;\nconst Entry test_fns[] = {' + ','.join(f'{{{i}u,F_{i:x}}}' for i in range(len(kept))) + '};\n')
        f.write(f'const uint32_t test_count = {len(kept)};\n')
    exe = os.path.join(work, 'native')
    r = subprocess.run(['clang', '-O1', '-ffp-contract=off', '-fno-strict-aliasing', '-w', '-DRBX18_FLAGS', '-o', exe, os.path.join(work, 'fns.c'),
                        os.path.join(ROOT, 'test', 'native_main.c'), os.path.join(ROOT, 'runtime', 'neon.c'), '-lm'], capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr[:4000])
    return exe, kept, unsupported


def vectors(rng, text):
    if re.search(r'\.f32|\.f64', text):
        pick = lambda: rng.choice([0.0, 1.0, -1.0, 0.5, -2.25, 3.75, 100.5, -1000.125, 65535.0, 123456.75, rng.uniform(-50, 50), rng.uniform(-1e9, 1e9)])
        if '.f64' in text and 'f32' not in text:
            return struct.pack('<32d', *[pick() for _ in range(32)])
        if '.f64' in text:
            half = struct.pack('<32f', *[pick() for _ in range(32)])
            return half + struct.pack('<16d', *[pick() for _ in range(16)]) if not text.startswith(('vcvt.f32.f64',)) else struct.pack('<32d', *[pick() for _ in range(32)])
        return struct.pack('<64f', *[pick() for _ in range(64)])
    if rng.random() < 0.3:
        return struct.pack('<128h', *[rng.randrange(-20, 20) for _ in range(128)])
    return rng.randbytes(256)


def same(a, b, text):
    if a == b:
        return True
    if '.f64' in text:
        x, y = struct.unpack('<32d', a), struct.unpack('<32d', b)
        if all(p == q or p != p and q != q for p, q in zip(x, y)):
            return True
    if '.f32' in text:
        x, y = struct.unpack('<64f', a), struct.unpack('<64f', b)
        return all(p == q or p != p and q != q for p, q in zip(x, y))
    return False


def run(args):
    exe, part, cases, seed = args
    rng = random.Random(seed)
    uc = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    uc.mem_map(CODE, 0x1000)
    uc.mem_map(SENTINEL, 0x1000)
    uc.mem_map(REGION, 0x10000)
    uc.reg_write(U.UC_ARM_REG_C1_C0_2, uc.reg_read(U.UC_ARM_REG_C1_C0_2) | (0xf << 20))
    uc.reg_write(U.UC_ARM_REG_FPEXC, 0x40000000)
    proc = subprocess.Popen([exe, '/dev/null'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    fails = []
    done = skipped = 0
    for index, (t, code, text, count, bases, indexes) in part:
        at = CODE + 64 * (index % 32)
        uc.mem_write(at, code + (b'\x70\x47' if t else b'\x1e\xff\x2f\xe1'))
        uc.ctl_remove_cache(at, at + 32)
        ran = 0
        for k in range(cases):
            mem = rng.randbytes(REGION_LEN)
            regs = [rng.choice([rng.getrandbits(32), rng.randrange(0, 64), 0xffffffff - rng.randrange(4), 0x80000000]) for _ in range(13)] + [REGION + 0x1000, SENTINEL | 1]
            for i in indexes:
                regs[i] = rng.randrange(0, 0x40) * 4
            for i in bases:
                regs[i] = REGION + 0x1000 + rng.randrange(-8, 8) * 32
            vfp = vectors(rng, text)
            nzcv = rng.randrange(16)
            uc.mem_write(REGION, mem)
            uc.reg_write(U.UC_ARM_REG_CPSR, 0x10 | nzcv << 28 | (0x20 if t else 0))
            uc.reg_write(U.UC_ARM_REG_FPSCR, 0)
            for r, v in zip(CORE, regs):
                uc.reg_write(r, v)
            for i in range(32):
                uc.reg_write(U.UC_ARM_REG_D0 + i, struct.unpack_from('<Q', vfp, 8 * i)[0])
            try:
                uc.emu_start(at | (1 if t else 0), SENTINEL, count=8)
            except UcError:
                continue
            if uc.reg_read(U.UC_ARM_REG_PC) & ~1 != SENTINEL:
                continue
            ran += 1
            want = [uc.reg_read(r) for r in CORE]
            wvfp = b''.join(struct.pack('<Q', uc.reg_read(U.UC_ARM_REG_D0 + i)) for i in range(32))
            wmem = bytes(uc.mem_read(REGION, REGION_LEN))
            wflags = uc.reg_read(U.UC_ARM_REG_CPSR) >> 28
            wfp = uc.reg_read(U.UC_ARM_REG_FPSCR) >> 28
            proc.stdin.write(struct.pack('<4I', index, REGION, REGION_LEN, nzcv) + struct.pack('<16I', *regs, 0) + vfp + mem)
            proc.stdin.flush()
            st = struct.unpack('<I', proc.stdout.read(4))[0]
            got = struct.unpack('<16I', proc.stdout.read(64))
            gvfp = proc.stdout.read(256)
            gmem = proc.stdout.read(REGION_LEN)
            bad = []
            if st & 0xff:
                bad.append(f'status {st & 0xff}')
            for i in range(15):
                if got[i] != want[i]:
                    bad.append(f'r{i} {got[i]:08x} want {want[i]:08x}')
            if not same(gvfp, wvfp, text):
                i = next(i for i in range(0, 256, 8) if gvfp[i:i + 8] != wvfp[i:i + 8])
                bad.append(f'd{i // 8} {gvfp[i:i + 8].hex()} want {wvfp[i:i + 8].hex()} had {vfp[i:i + 8].hex()}')
            if gmem != wmem:
                bad.append('memory')
            if (st >> 8 & 15) != wflags:
                bad.append(f'nzcv {st >> 8 & 15:04b} want {wflags:04b} had {nzcv:04b}')
            if text.startswith('vcmp') and (st >> 12 & 15) != wfp:
                bad.append(f'fpscr {st >> 12 & 15:04b} want {wfp:04b}')
            if bad:
                fails.append((text, count, t, bad))
                break
        done += bool(ran)
        skipped += not ran
    proc.stdin.close()
    proc.wait()
    return done, skipped, fails


def main():
    only = re.compile(sys.argv[1]) if len(sys.argv) > 1 else None
    per_shape = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    cases = int(sys.argv[3]) if len(sys.argv) > 3 else 12
    found = collect(os.path.join(OUT, 'image.bin'))
    tests = []
    for (t, mnem, ops), (count, ex) in found.items():
        if only and not only.match(mnem):
            continue
        for code, text in list(ex.items())[:per_shape]:
            tests.append((t, code, text, count))
    exe, kept, unsupported = build(tests)
    from recomp import REG
    names = {v: i for i, v in enumerate(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12', 'sp', 'lr'])}
    items = []
    for i, (t, code, text, count, ins) in enumerate(kept):
        bases = {names[REG[o.base]] for o in ins.ops if o.kind == 'm' and o.base in REG}
        indexes = {names[REG[o.index]] for o in ins.ops if o.kind == 'm' and o.index in REG}
        if re.match(r'(v?ldm|v?stm)', text) and ins.ops[0].reg in REG:
            bases.add(names[REG[ins.ops[0].reg]])
        items.append((i, (t, code, text, count, bases, indexes)))
    n = 4
    done = skipped = 0
    fails = []
    with multiprocessing.Pool(n) as pool:
        for d, s, f in pool.imap_unordered(run, [(exe, items[i::n], cases, 7 + i) for i in range(n)]):
            done += d
            skipped += s
            fails += f
    print(f'{len(found)} instruction shapes, {len(kept)} instructions: {done} compared, {skipped} not runnable in the emulator, {len(fails)} differ')
    print(f'untranslated: {len(unsupported)}')
    for text, count in unsupported.most_common(40):
        print(f'  {count:6d} {text}')
    for text, count, t, bad in sorted(fails, key=lambda f: -f[1])[:120]:
        print(f'DIFF {count:6d} {"T" if t else "A"} {text}: {"; ".join(bad[:3])}')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
