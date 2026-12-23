import bisect
import json
import os
import re
import struct
import sys
from collections import Counter
from capstone import Cs, CS_ARCH_ARM, CS_MODE_THUMB, CS_MODE_ARM
from capstone import arm as A
from elfimage import Image, BASE, IMPORT_BASE, IMPORT_STRIDE

REG = {f'r{i}': f'r{i}' for i in range(13)}
REG.update({'sb': 'r9', 'sl': 'r10', 'fp': 'r11', 'ip': 'r12', 'sp': 'sp', 'lr': 'lr'})
CORE = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12', 'sp', 'lr']
CONDS = {
    A.ARM_CC_EQ: 'z', A.ARM_CC_NE: '!z', A.ARM_CC_HS: 'cf', A.ARM_CC_LO: '!cf',
    A.ARM_CC_MI: 'n', A.ARM_CC_PL: '!n', A.ARM_CC_VS: 'v', A.ARM_CC_VC: '!v',
    A.ARM_CC_HI: '(cf&&!z)', A.ARM_CC_LS: '(!cf||z)', A.ARM_CC_GE: '(n==v)',
    A.ARM_CC_LT: '(n!=v)', A.ARM_CC_GT: '(!z&&n==v)', A.ARM_CC_LE: '(z||n!=v)',
}
SHIFT = {A.ARM_SFT_ASR: 'ASR', A.ARM_SFT_LSL: 'LSL', A.ARM_SFT_LSR: 'LSR', A.ARM_SFT_ROR: 'ROR', A.ARM_SFT_RRX: 'RRX',
         A.ARM_SFT_ASR_REG: 'ASR', A.ARM_SFT_LSL_REG: 'LSL', A.ARM_SFT_LSR_REG: 'LSR', A.ARM_SFT_ROR_REG: 'ROR', A.ARM_SFT_RRX_REG: 'RRX'}
SHIFT_REG = {A.ARM_SFT_ASR_REG, A.ARM_SFT_LSL_REG, A.ARM_SFT_LSR_REG, A.ARM_SFT_ROR_REG, A.ARM_SFT_RRX_REG}


class Unsupported(Exception):
    pass


class Op:
    __slots__ = ('kind', 'reg', 'imm', 'base', 'index', 'disp', 'lshift', 'sub', 'stype', 'sval', 'sreg', 'vidx', 'fp', 'wide')

    def __init__(self, ins, o):
        self.kind = None
        self.reg = self.base = self.index = None
        self.imm = self.disp = self.lshift = 0
        self.sub = bool(o.subtracted)
        self.stype = o.shift.type
        self.sval = o.shift.value
        self.sreg = ins.reg_name(o.shift.value) if o.shift.type in SHIFT_REG else None
        self.vidx = o.vector_index
        self.fp = None
        self.wide = 0
        if o.type == A.ARM_OP_REG:
            self.kind = 'r'
            self.reg = ins.reg_name(o.reg)
        elif o.type == A.ARM_OP_IMM:
            self.kind = 'i'
            self.imm = o.imm & 0xffffffff
            wide = re.search(r'#(0x[0-9a-f]+)$', ins.op_str)
            self.wide = int(wide.group(1), 16) if wide else o.imm & 0xffffffffffffffff
        elif o.type == A.ARM_OP_MEM:
            self.kind = 'm'
            self.base = ins.reg_name(o.mem.base) if o.mem.base else None
            self.index = ins.reg_name(o.mem.index) if o.mem.index else None
            self.disp = o.mem.disp
            self.lshift = o.mem.lshift
        elif o.type == A.ARM_OP_FP:
            self.kind = 'f'
            self.fp = o.fp
        elif o.type == A.ARM_OP_SYSREG:
            self.kind = 's'
            self.reg = o.reg
        else:
            self.kind = 'x'
            self.imm = o.imm


class Insn:
    __slots__ = ('addr', 'size', 'id', 'mnem', 'opstr', 'cc', 'ops', 'wb', 'post', 'uf', 'thumb', 'regs_write', 'shift')

    def __init__(self, i, thumb):
        self.addr = i.address
        self.size = i.size
        self.id = i.id
        self.mnem = i.mnemonic
        self.opstr = i.op_str
        self.cc = i.cc
        self.ops = [Op(i, o) for o in i.operands]
        self.wb = i.writeback
        self.post = i.post_index
        self.uf = i.update_flags
        if self.uf and i.mnemonic[:3] in ('adc', 'sbc', 'rsc'):
            self.uf = i.mnemonic[3:4] == 's'
        self.thumb = thumb
        last = i.operands[-1] if i.operands else None
        self.shift = (last.shift.type, last.shift.value) if last is not None and last.type == A.ARM_OP_REG else (0, 0)
        try:
            self.regs_write = {i.reg_name(r) for r in i.regs_access()[1]}
        except Exception:
            self.regs_write = set()

    @property
    def pc(self):
        return self.addr + (4 if self.thumb else 8)

    @property
    def dt(self):
        parts = self.mnem.split('.')
        return parts[1:] if len(parts) > 1 else []


class Decoder:
    def __init__(self, image):
        self.im = image
        self.mt = Cs(CS_ARCH_ARM, CS_MODE_THUMB)
        self.mt.detail = True
        self.ma = Cs(CS_ARCH_ARM, CS_MODE_ARM)
        self.ma.detail = True

    def run(self, addr, thumb, limit=4096):
        md = self.mt if thumb else self.ma
        end = min(addr + limit, self.im.text_hi)
        for i in md.disasm(bytes(self.im.mem[addr:end]), addr):
            yield Insn(i, thumb)


def is_pc_write(ins):
    if ins.id in (A.ARM_INS_POP, A.ARM_INS_LDM, A.ARM_INS_LDMDB, A.ARM_INS_LDMIB, A.ARM_INS_LDMDA):
        return any(o.kind == 'r' and o.reg == 'pc' for o in ins.ops[1 if ins.id != A.ARM_INS_POP else 0:])
    if ins.id in (A.ARM_INS_B, A.ARM_INS_BX, A.ARM_INS_BL, A.ARM_INS_BLX, A.ARM_INS_CBZ, A.ARM_INS_CBNZ, A.ARM_INS_TBB, A.ARM_INS_TBH):
        return False
    if ins.id in (A.ARM_INS_CMP, A.ARM_INS_CMN, A.ARM_INS_TST, A.ARM_INS_TEQ, A.ARM_INS_STR, A.ARM_INS_STRB, A.ARM_INS_STRH, A.ARM_INS_STRD, A.ARM_INS_PUSH, A.ARM_INS_STM, A.ARM_INS_STMDB):
        return False
    return bool(ins.ops) and ins.ops[0].kind == 'r' and ins.ops[0].reg == 'pc'


TERMINATORS = 'term'


SETJMPS = ('setjmp', '_setjmp', 'sigsetjmp')


class Function:
    def __init__(self, entry, thumb, lo, hi):
        self.entry = entry
        self.thumb = thumb
        self.lo = lo
        self.hi = hi
        self.insns = {}
        self.targets = set()
        self.calls = set()
        self.tails = set()
        self.tables = {}
        self.jumps = {}
        self.problems = []
        self.resumes = set()


class Program:
    def __init__(self, path):
        self.im = Image(path)
        self.dec = Decoder(self.im)
        self.exidx = sorted(set(self.im.exidx_list))
        self.exidx_set = set(self.exidx)
        self.arm_ptrs = {p for p in self.im.code_pointers if not p & 1}
        self.thumb_ptrs = {p & ~1 for p in self.im.code_pointers if p & 1}
        self.entries = {}
        self.functions = {}
        self.unresolved_tables = []
        self.pads = self.im.landing_pads()

    def collect_evidence(self):
        votes = {}
        quick = {False: Cs(CS_ARCH_ARM, CS_MODE_ARM), True: Cs(CS_ARCH_ARM, CS_MODE_THUMB)}
        starts = self.exidx + [self.im.text_hi]
        for k in range(len(starts) - 1):
            lo, hi = starts[k], starts[k + 1]
            if not (self.im.text_lo <= lo < hi <= self.im.text_hi) or hi - lo > 0x100000:
                continue
            thumb = self.guess_mode(lo)
            code = bytes(self.im.mem[lo:hi])
            for size, mnem, ops in ((i[1], i[2], i[3]) for i in quick[thumb].disasm_lite(code, lo)):
                if mnem not in ('bl', 'blx') or not ops.startswith('#'):
                    continue
                try:
                    t = int(ops[1:], 16)
                except ValueError:
                    continue
                if not (self.im.text_lo <= t < self.im.text_hi):
                    continue
                tm = thumb if mnem == 'bl' else not thumb
                v = votes.setdefault(t & ~1, [0, 0])
                v[1 if tm else 0] += 1
        self.evidence = {a: v[1] > v[0] for a, v in votes.items() if v[0] != v[1]}

    def guess_mode(self, addr):
        if addr in self.thumb_ptrs:
            return True
        if addr in self.arm_ptrs:
            return False
        if addr % 4 == 0:
            words = [self.im.u32(addr + 4 * i) for i in range(8)]
            if (words[0] >> 28) == 0xE and sum(1 for w in words if (w >> 28) in (0xE, 0x0, 0x1)) >= 7:
                try:
                    ins = list(self.dec.run(addr, False, 32))
                except Exception:
                    ins = []
                if len(ins) >= 6 and not any(i.mnem.split('.')[0] in ('ldc', 'stc', 'ldcl', 'stcl', 'cdp', 'mcr', 'mrc', 'mcrr', 'mrrc') for i in ins):
                    return False
        return self.heuristic_mode(addr)

    def mode_of(self, addr):
        if addr in self.thumb_ptrs:
            return True
        if addr in self.arm_ptrs:
            return False
        ev = getattr(self, 'evidence', {}).get(addr)
        if ev is not None:
            return ev
        return self.guess_mode(addr)

    def heuristic_mode(self, addr):
        if addr % 4 == 0 and (self.im.u32(addr) >> 28) == 0xE:
            try:
                ins = list(self.dec.run(addr, False, 16))
                if len(ins) == 4 and all(i.cc == A.ARM_CC_AL for i in ins):
                    return False
            except Exception:
                pass
        return True

    def extent(self, addr):
        i = bisect.bisect_right(self.exidx, addr)
        lo = self.exidx[i - 1] if i > 0 else self.im.text_lo
        hi = self.exidx[i] if i < len(self.exidx) else self.im.text_hi
        return lo, hi

    def add_entry(self, addr, thumb):
        if not (self.im.text_lo <= addr < self.im.text_hi):
            return False
        if addr in self.entries:
            return False
        self.entries[addr] = thumb
        return True

    def seed(self):
        self.collect_evidence()
        for p in self.im.code_pointers:
            self.add_entry(p & ~1, bool(p & 1))
        for a in self.im.exports.values():
            self.add_entry(a & ~1, self.mode_of(a & ~1) if not a & 1 else True)
        for a in self.im.init_list:
            if a not in (0, 0xffffffff - BASE + 1):
                self.add_entry(a & ~1, bool(a & 1))
        for a in self.exidx:
            if a not in self.entries:
                self.add_entry(a, self.mode_of(a))

    def resolve_call(self, target, thumb):
        name = self.im.plt_target(target)
        if isinstance(name, str):
            return ('import', name)
        if isinstance(name, int):
            return ('func', name & ~1, bool(name & 1) or self.mode_of(name & ~1) if not name & 1 else True)
        return ('func', target, thumb)

    def track_table(self, fn, ins, lit, tb, pending, work):
        ops = ins.ops
        iid = ins.id
        if pending is not None and ins.addr - pending[2] > 8:
            pending = None
        if iid == A.ARM_INS_ADD and fn.thumb and len(ops) == 2 and ops[0].kind == 'r' and ops[1].kind == 'r' and ops[1].reg == 'pc' and ops[0].reg in lit:
            tb[ops[0].reg] = (lit[ops[0].reg] + ins.pc) & 0xffffffff
            return pending
        if iid == A.ARM_INS_ADR and len(ops) == 2 and ops[0].kind == 'r' and ops[1].kind == 'i':
            tb[ops[0].reg] = ((ins.pc & ~3) + ops[1].imm) & 0xffffffff
            return pending
        if iid == A.ARM_INS_ADD and fn.thumb and len(ops) == 3 and ops[0].kind == 'r' and ops[1].kind == 'r' and ops[1].reg == 'pc' and ops[2].kind == 'i':
            tb[ops[0].reg] = ((ins.pc & ~3) + ops[2].imm) & 0xffffffff
            return pending
        if iid == A.ARM_INS_ADD and fn.thumb and len(ops) == 3 and all(o.kind == 'r' for o in ops) and ops[1].reg in tb and ops[2].stype == A.ARM_SFT_LSL and ops[2].sval == 2:
            n = self.table_count(fn, ins, ops[2].reg)
            base = tb[ops[1].reg]
            tb.pop(ops[0].reg, None)
            return (base, n, ins.addr, True) if n else None
        if iid == A.ARM_INS_LDR and len(ops) == 2 and ops[1].kind == 'm' and ops[1].base in tb and ops[1].index and not ops[1].disp:
            n = None
            if ops[1].lshift == 2 or (ops[1].stype == A.ARM_SFT_LSL and ops[1].sval == 2):
                n = self.table_count(fn, ins, ops[1].index)
            else:
                for back in range(2, 24, 2):
                    p = fn.insns.get(ins.addr - back)
                    if p is not None and p.id == A.ARM_INS_LSL and len(p.ops) == 3 and p.ops[0].reg == ops[1].index and p.ops[2].kind == 'i' and p.ops[2].imm == 2:
                        n = self.table_count(fn, p, p.ops[1].reg)
                        break
            pending = (tb[ops[1].base], n, ins.addr) if n else None
        elif pending is not None and ((iid == A.ARM_INS_MOV and len(ops) == 2 and ops[0].kind == 'r' and ops[0].reg == 'pc') or (iid == A.ARM_INS_BX and ops and ops[0].kind == 'r' and ops[0].reg != 'lr')):
            base, n = pending[0], pending[1]
            if n <= 4096 and base + 4 * n <= len(self.im.mem):
                ts = []
                for k in range(n):
                    t = (base + 4 * k) & ~1 if len(pending) > 3 else (base + self.im.u32(base + 4 * k)) & 0xffffffff & ~1
                    if fn.lo <= t < fn.hi:
                        ts.append(t)
                if ts:
                    fn.jumps[ins.addr] = sorted(set(ts))
                    for t in ts:
                        fn.targets.add(t)
                        work.append(t)
            pending = None
        for r in ins.regs_write:
            tb.pop(r, None)
        return pending

    def track_pointer(self, ins, lit, out):
        ops = ins.ops
        iid = ins.id
        if iid == A.ARM_INS_LDR and len(ops) == 2 and ops[0].kind == 'r' and ops[1].kind == 'm' and ops[1].base == 'pc' and ops[1].index is None and ins.cc in (A.ARM_CC_AL, A.ARM_CC_INVALID):
            a = (ins.pc & ~3) + ops[1].disp
            if self.im.text_lo <= a and a + 4 <= len(self.im.mem):
                lit[ops[0].reg] = self.im.u32(a)
                return
        if iid == A.ARM_INS_ADD and ops and ops[0].kind == 'r':
            regs = [o.reg for o in ops if o.kind == 'r']
            other = None
            if len(ops) == 2 and len(regs) == 2 and regs[1] == 'pc':
                other = regs[0]
            elif len(ops) == 3 and len(regs) == 3 and 'pc' in regs[1:]:
                other = regs[2] if regs[1] == 'pc' else regs[1]
            if other is not None and other in lit:
                v = (lit[other] + ins.pc) & 0xffffffff
                t = v & ~1
                if self.im.text_lo <= t < self.im.text_hi:
                    if v & 1:
                        out.append((t, True))
                    elif t in self.exidx_set:
                        out.append((t, self.mode_of(t)))
                    elif not ins.thumb:
                        out.append((t, False))
        for r in ins.regs_write:
            lit.pop(r, None)

    def table_count(self, fn, ins, reg):
        best = None
        other = None
        for back in range(2, 96, 2):
            p = fn.insns.get(ins.addr - back)
            if p is None:
                continue
            if back >= 40 and p.uf and p.id != A.ARM_INS_CMP:
                break
            if p.id == A.ARM_INS_CMP and len(p.ops) == 2 and p.ops[0].kind == 'r' and p.ops[1].kind == 'i':
                if p.ops[0].reg == reg:
                    best = p.ops[1].imm + 1
                    break
                if other is None:
                    other = (p.ops[0].reg, p.ops[1].imm)
                    continue
            if other and p.id == A.ARM_INS_LSR and len(p.ops) == 3 and p.ops[0].reg == other[0] and p.ops[1].kind == 'r' and p.ops[1].reg == reg and p.ops[2].kind == 'i':
                best = (other[1] + 1) << p.ops[2].imm
                break
            if reg in p.regs_write and p.id != A.ARM_INS_CMP:
                break
        return best

    def lift(self, entry):
        thumb = self.entries[entry]
        lo, hi = self.extent(entry)
        if entry < lo or entry >= hi:
            lo, hi = entry, entry + 4
        fn = Function(entry, thumb, lo, hi)
        work = [entry]
        for pad in self.pads.get(entry, ()) if entry == lo else ():
            if lo <= pad < hi:
                fn.resumes.add(pad)
                fn.targets.add(pad)
                work.append(pad)
        seen_blocks = set()
        new_entries = []
        while work:
            start = work.pop()
            if start in seen_blocks:
                continue
            seen_blocks.add(start)
            addr = start
            stopped = False
            lit = {}
            tb = {}
            pending = None
            it_left = 0
            for ins in self.dec.run(start, thumb, max(64, hi - start + 4)):
                if ins.addr != addr:
                    break
                in_it = it_left > 0
                it_left = len(ins.mnem) - 1 if ins.id == A.ARM_INS_IT else max(0, it_left - 1)
                if ins.addr in fn.insns and ins.addr != start and not in_it and ins.id != A.ARM_INS_IT:
                    stopped = True
                    break
                fn.insns[ins.addr] = ins
                addr = ins.addr + ins.size
                pending = self.track_table(fn, ins, lit, tb, pending, work)
                self.track_pointer(ins, lit, new_entries)
                cond = ins.cc not in (A.ARM_CC_AL, A.ARM_CC_INVALID)
                iid = ins.id
                if iid == A.ARM_INS_B or iid in (A.ARM_INS_CBZ, A.ARM_INS_CBNZ):
                    t = ins.ops[-1].imm
                    if lo <= t < hi:
                        fn.targets.add(t)
                        work.append(t)
                    else:
                        r = self.resolve_call(t, thumb)
                        if r[0] == 'func':
                            new_entries.append((r[1], r[2]))
                        fn.tails.add(t)
                    if iid == A.ARM_INS_B and not cond:
                        stopped = True
                        break
                    continue
                if iid in (A.ARM_INS_BL, A.ARM_INS_BLX):
                    if ins.ops and ins.ops[0].kind == 'i':
                        t = ins.ops[0].imm
                        tm = thumb if iid == A.ARM_INS_BL else not thumb
                        r = self.resolve_call(t, tm)
                        if r[0] == 'func':
                            new_entries.append((r[1], r[2]))
                        elif r[1] in SETJMPS:
                            fn.resumes.add(ins.addr + ins.size)
                        fn.calls.add(t)
                    continue
                if iid in (A.ARM_INS_TBB, A.ARM_INS_TBH):
                    m = ins.ops[0]
                    n = self.table_count(fn, ins, m.index)
                    if n is None or n > 4096:
                        fn.problems.append(('table', ins.addr))
                        self.unresolved_tables.append(ins.addr)
                        stopped = True
                        break
                    tb = ins.addr + 4
                    ts = []
                    for k in range(n):
                        off = self.im.mem[tb + k] if iid == A.ARM_INS_TBB else self.im.u16(tb + 2 * k)
                        ts.append(tb + 2 * off)
                    fn.tables[ins.addr] = ts
                    for t in ts:
                        fn.targets.add(t)
                        work.append(t)
                    stopped = True
                    break
                if iid == A.ARM_INS_ADD and not thumb and len(ins.ops) == 3 and ins.ops[0].kind == 'r' and ins.ops[0].reg == 'pc' and ins.ops[1].kind == 'r' and ins.ops[1].reg == 'pc' and ins.ops[2].kind == 'r' and ins.shift == (A.ARM_SFT_LSL, 2):
                    n = self.table_count(fn, ins, ins.ops[2].reg)
                    if n is not None and n <= 4096:
                        ts = [ins.addr + 8 + 4 * k for k in range(n)]
                        fn.tables[ins.addr] = ts
                        for t in ts:
                            fn.targets.add(t)
                            work.append(t)
                        if not cond:
                            stopped = True
                            break
                        continue
                if iid == A.ARM_INS_BX or is_pc_write(ins):
                    if not cond:
                        stopped = True
                        break
                    continue
                if iid in (A.ARM_INS_UDF, A.ARM_INS_BKPT):
                    stopped = True
                    break
            if not stopped and addr < hi:
                fn.problems.append(('decode', addr))
        return fn, new_entries

    def is_code(self, addr):
        return self.im.text_lo <= addr < self.im.text_hi

    def discover(self, log=None, sink=None):
        self.seed()
        queue = sorted(self.entries, reverse=True)
        while queue:
            e = queue.pop()
            if e in self.functions:
                continue
            fn, new = self.lift(e)
            for a, t in new:
                if self.add_entry(a, t):
                    queue.append(a)
            if sink:
                sink(fn)
            fn.insns = None
            fn.tables = None
            self.functions[e] = fn
            if log and len(self.functions) % 5000 == 0:
                log(f'{len(self.functions)} functions, {len(queue)} queued')
