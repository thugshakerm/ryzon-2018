import os
import random
import re
import struct
import subprocess
import sys

from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_ARM, UC_HOOK_CODE
from unicorn import arm_const as U

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'out')
BASE = 0x01000000
REGION = 0x30000000
REGION_LEN = 0x10000
STACK_TOP = REGION + REGION_LEN - 0x100
SENTINEL = 0x00f00000
CORE = [U.UC_ARM_REG_R0 + i for i in range(13)] + [U.UC_ARM_REG_SP, U.UC_ARM_REG_LR, U.UC_ARM_REG_PC]
BAD = re.compile(r'\b(ICALL|ITAIL|JMP|TRAP|rt_setjmp|rt_svc|H_\w+)\(?')
CALLEE = re.compile(r'\b(?:CALL|TAIL)\(F_([0-9a-f]+)\)')


def all_functions():
    gen = os.path.join(OUT, 'gen')
    fns = {}
    for name in sorted(os.listdir(gen)):
        if not re.match(r'f\d+\.c$', name):
            continue
        text = open(os.path.join(gen, name)).read()
        for m in re.finditer(r'^void F_([0-9a-f]+)\(Cpu \*c\) \{\n(.*?)^\}$', text, re.S | re.M):
            fns[int(m.group(1), 16)] = m.group(0)
    return fns


def closure(fns, root, cap=60):
    seen = {root}
    todo = [root]
    while todo:
        a = todo.pop()
        body = fns.get(a)
        if body is None or BAD.search(body):
            return None
        for t in CALLEE.findall(body):
            t = int(t, 16)
            if t not in seen:
                seen.add(t)
                todo.append(t)
                if len(seen) > cap:
                    return None
    return seen


def leaf_functions(limit, seed):
    fns = all_functions()
    pick = os.environ.get('FUNCS')
    roots = [int(x, 16) for x in pick.split(',')] if pick else list(fns)
    if not pick:
        random.Random(seed).shuffle(roots)
    chosen = []
    bodies = {}
    for r in roots:
        cl = closure(fns, r)
        if cl is None or len(fns[r]) < 200 and not pick:
            if pick:
                print(f'F_{r:x} calls imports or indirect code; not testable')
            continue
        chosen.append(r)
        for a in cl:
            bodies[a] = fns[a]
        if len(chosen) >= limit:
            break
    return chosen, bodies


def build(roots, bodies):
    work = os.path.join(OUT, 'difftest')
    os.makedirs(work, exist_ok=True)
    src = os.path.join(work, 'fns.c')
    with open(src, 'w') as f:
        f.write('#include "../../runtime/cpu.h"\n#include "../../runtime/neon.h"\n')
        for a in bodies:
            f.write(f'void F_{a:x}(Cpu *c);\n')
        for body in bodies.values():
            f.write(body + '\n')
        f.write('typedef struct { uint32_t addr; GuestFn fn; } Entry;\n')
        f.write('const Entry test_fns[] = {' + ','.join(f'{{0x{BASE + a:x}u,F_{a:x}}}' for a in roots) + '};\n')
        f.write(f'const uint32_t test_count = {len(roots)};\n')
    exe = os.path.join(work, 'native')
    cmd = ['clang', '-O1', '-ffp-contract=off', '-fno-strict-aliasing', '-w', '-o', exe, src,
           os.path.join(ROOT, 'test', 'native_main.c'), os.path.join(ROOT, 'runtime', 'neon.c'), '-lm']
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr[:5000])
    return exe


def thumb_of(addr, mode_hint):
    return mode_hint


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 300
    cases = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    roots, bodies = leaf_functions(limit, seed)
    exe = build(roots, bodies)
    print(f'testing {len(roots)} functions ({len(bodies)} with callees)', flush=True)
    image = open(os.path.join(OUT, 'image.bin'), 'rb').read()
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    modes = {}
    for name in sorted(os.listdir(os.path.join(OUT, 'gen'))):
        pass
    uc = Uc(UC_ARCH_ARM, UC_MODE_THUMB)
    size = (len(image) + 0x2000000 + 0xfff) & ~0xfff
    uc.mem_map(BASE, size)
    uc.mem_write(BASE, image)
    uc.mem_map(REGION, REGION_LEN)
    uc.mem_map(SENTINEL, 0x1000)
    uc.mem_map(0x00800000, 0x1000)
    rng = random.Random(seed * 7919)
    proc = subprocess.Popen([exe, os.path.join(OUT, 'image.bin')], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    fpexc = 0x40000000
    uc.reg_write(U.UC_ARM_REG_C1_C0_2, uc.reg_read(U.UC_ARM_REG_C1_C0_2) | (0xf << 20))
    uc.reg_write(U.UC_ARM_REG_FPEXC, fpexc)
    stats = {'ok': 0, 'diff': 0, 'skip': 0}
    diffs = []
    thumb_entries = load_modes()
    for addr in roots:
        thumb = thumb_entries.get(addr, True)
        for k in range(cases):
            mem = bytearray(rng.randbytes(REGION_LEN))
            regs = [rng.choice([REGION + rng.randrange(0, 0x8000, 4), rng.getrandbits(32), rng.randrange(0, 64), REGION + 0x4000]) for _ in range(13)]
            regs += [STACK_TOP, SENTINEL | 1, 0]
            vfp = rng.randbytes(256)
            uc.mem_write(REGION, bytes(mem))
            uc.reg_write(U.UC_ARM_REG_CPSR, 0x10 | (0x20 if thumb else 0))
            for i, r in enumerate(CORE[:15]):
                uc.reg_write(r, regs[i])
            for i in range(32):
                uc.reg_write(U.UC_ARM_REG_D0 + i, struct.unpack_from('<Q', vfp, 8 * i)[0])
            err = None
            try:
                uc.emu_start(BASE + addr + (1 if thumb else 0), SENTINEL, count=200000)
            except UcError as e:
                err = str(e)
            pc = uc.reg_read(U.UC_ARM_REG_PC)
            if err or (pc & ~1) != SENTINEL:
                stats['skip'] += 1
                image_restore(uc, image, proc, addr, regs, vfp, mem)
                continue
            u_regs = [uc.reg_read(r) for r in CORE[:15]]
            u_vfp = b''.join(struct.pack('<Q', uc.reg_read(U.UC_ARM_REG_D0 + i)) for i in range(32))
            u_mem = uc.mem_read(REGION, REGION_LEN)
            proc.stdin.write(struct.pack('<4I', BASE + addr, REGION, REGION_LEN, 0))
            proc.stdin.write(struct.pack('<16I', *regs, ))
            proc.stdin.write(vfp)
            proc.stdin.write(bytes(mem))
            proc.stdin.flush()
            st = struct.unpack('<I', proc.stdout.read(4))[0]
            n_regs = struct.unpack('<16I', proc.stdout.read(64))
            n_vfp = proc.stdout.read(256)
            n_mem = proc.stdout.read(REGION_LEN)
            bad = []
            if st:
                bad.append(f'native status {st}')
            for i in range(14):
                if i == 12:
                    continue
                if n_regs[i] != u_regs[i]:
                    bad.append(f'r{i} {n_regs[i]:08x} vs {u_regs[i]:08x}')
            for i in range(16):
                if n_vfp[8 * i:8 * i + 8] != u_vfp[8 * i:8 * i + 8]:
                    bad.append(f'd{i}')
                    break
            if n_mem != u_mem:
                j = next(i for i in range(REGION_LEN) if n_mem[i] != u_mem[i])
                bad.append(f'mem +{j:x}')
            if bad:
                stats['diff'] += 1
                diffs.append((addr, k, bad))
                uc.mem_write(REGION, bytes(n_mem))
            else:
                stats['ok'] += 1
    proc.stdin.close()
    proc.wait()
    print(stats)
    seen = set()
    for addr, k, bad in diffs:
        if addr in seen:
            continue
        seen.add(addr)
        print(f'F_{addr:x} case {k}: {", ".join(bad[:6])}')
        if len(seen) > 40:
            break


def image_restore(uc, image, proc, addr, regs, vfp, mem):
    proc.stdin.write(struct.pack('<4I', BASE + addr, REGION, REGION_LEN, 0))
    proc.stdin.write(struct.pack('<16I', *regs))
    proc.stdin.write(vfp)
    proc.stdin.write(bytes(mem))
    proc.stdin.flush()
    proc.stdout.read(4 + 64 + 256 + REGION_LEN)


def load_modes():
    path = os.path.join(OUT, 'modes.txt')
    modes = {}
    if os.path.exists(path):
        for line in open(path):
            a, t = line.split()
            modes[int(a, 16)] = t == '1'
    return modes


if __name__ == '__main__':
    main()
