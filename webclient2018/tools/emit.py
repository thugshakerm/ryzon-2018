import re
import os
import struct
from capstone import arm as A
from elfimage import BASE
from recomp import REG, CONDS, SHIFT, SHIFT_REG, Unsupported, is_pc_write

TRACE = bool(os.environ.get('RECOMP_TRACE'))
NEON_DT = {'8': 1, '16': 2, '32': 4, '64': 8}


def h(x):
    return f'0x{x & 0xffffffff:x}u'


def regclass(name):
    if name in REG or name == 'pc':
        return 'r'
    if name[0] in 'sdq' and name[1:].isdigit():
        return name[0]
    return name


def vidx(name):
    return int(name[1:])


def voff(name):
    k = regclass(name)
    i = vidx(name)
    return {'s': 4 * i, 'd': 8 * i, 'q': 16 * i}[k]


def vbytes(name):
    return {'s': 4, 'd': 8, 'q': 16}[regclass(name)]


def esize(ins):
    for d in reversed(ins.dt):
        k = d.lstrip('isufp')
        if k in NEON_DT:
            return NEON_DT[k]
    return None


def etype(ins):
    for d in ins.dt:
        if d[0] in 'isufp' and d[1:] in NEON_DT:
            return d[0]
    return 'i'


ALU = {A.ARM_INS_ADD: 'add', A.ARM_INS_ADDW: 'add', A.ARM_INS_ADC: 'adc', A.ARM_INS_SUB: 'sub', A.ARM_INS_SUBW: 'sub',
       A.ARM_INS_SBC: 'sbc', A.ARM_INS_RSB: 'rsb', A.ARM_INS_RSC: 'rsc', A.ARM_INS_AND: 'and', A.ARM_INS_ORR: 'orr',
       A.ARM_INS_ORN: 'orn', A.ARM_INS_EOR: 'eor', A.ARM_INS_BIC: 'bic'}
LOGICAL = {'and': '&', 'orr': '|', 'eor': '^'}
LOADS = {A.ARM_INS_LDR: ('LD32', 4), A.ARM_INS_LDRB: ('LD8', 1), A.ARM_INS_LDRH: ('LD16', 2),
         A.ARM_INS_LDRSB: ('LDS8', 1), A.ARM_INS_LDRSH: ('LDS16', 2), A.ARM_INS_LDRT: ('LD32', 4),
         A.ARM_INS_LDRBT: ('LD8', 1), A.ARM_INS_LDRHT: ('LD16', 2), A.ARM_INS_LDRSBT: ('LDS8', 1), A.ARM_INS_LDRSHT: ('LDS16', 2)}
STORES = {A.ARM_INS_STR: ('ST32', 4), A.ARM_INS_STRB: ('ST8', 1), A.ARM_INS_STRH: ('ST16', 2),
          A.ARM_INS_STRT: ('ST32', 4), A.ARM_INS_STRBT: ('ST8', 1), A.ARM_INS_STRHT: ('ST16', 2)}
NOPS = {A.ARM_INS_IT, A.ARM_INS_NOP, A.ARM_INS_HINT, A.ARM_INS_YIELD, A.ARM_INS_WFE, A.ARM_INS_WFI, A.ARM_INS_SEV,
        A.ARM_INS_PLD, A.ARM_INS_PLDW, A.ARM_INS_PLI}
FENCES = {A.ARM_INS_DMB, A.ARM_INS_DSB, A.ARM_INS_ISB}
LDM = {A.ARM_INS_LDM: ('ia', 0), A.ARM_INS_LDMDB: ('db', 0), A.ARM_INS_LDMIB: ('ib', 0), A.ARM_INS_LDMDA: ('da', 0),
       A.ARM_INS_STM: ('ia', 1), A.ARM_INS_STMDB: ('db', 1), A.ARM_INS_STMIB: ('ib', 1), A.ARM_INS_STMDA: ('da', 1)}
VFP_BIN = {A.ARM_INS_VADD: '+', A.ARM_INS_VSUB: '-', A.ARM_INS_VMUL: '*', A.ARM_INS_VDIV: '/'}
NEON3 = {A.ARM_INS_VADD: 'add', A.ARM_INS_VSUB: 'sub', A.ARM_INS_VMUL: 'mul', A.ARM_INS_VMLA: 'mla', A.ARM_INS_VMLS: 'mls',
         A.ARM_INS_VAND: 'and', A.ARM_INS_VORR: 'orr', A.ARM_INS_VEOR: 'eor', A.ARM_INS_VBIC: 'bic', A.ARM_INS_VORN: 'orn',
         A.ARM_INS_VBSL: 'bsl', A.ARM_INS_VBIT: 'bit', A.ARM_INS_VBIF: 'bif', A.ARM_INS_VMAX: 'max', A.ARM_INS_VMIN: 'min',
         A.ARM_INS_VCEQ: 'ceq', A.ARM_INS_VCGT: 'cgt', A.ARM_INS_VCGE: 'cge', A.ARM_INS_VCLT: 'clt', A.ARM_INS_VCLE: 'cle',
         A.ARM_INS_VRHADD: 'rhadd', A.ARM_INS_VHADD: 'hadd', A.ARM_INS_VHSUB: 'hsub', A.ARM_INS_VQADD: 'qadd', A.ARM_INS_VQSUB: 'qsub',
         A.ARM_INS_VPADD: 'padd', A.ARM_INS_VPMAX: 'pmax', A.ARM_INS_VPMIN: 'pmin', A.ARM_INS_VABD: 'abd', A.ARM_INS_VTST: 'tst',
         A.ARM_INS_VRECPS: 'recps', A.ARM_INS_VRSQRTS: 'rsqrts', A.ARM_INS_VFMA: 'fma', A.ARM_INS_VFMS: 'fms',
         A.ARM_INS_VMULL: 'mull', A.ARM_INS_VMLAL: 'mlal', A.ARM_INS_VMLSL: 'mlsl', A.ARM_INS_VADDL: 'addl', A.ARM_INS_VSUBL: 'subl',
         A.ARM_INS_VADDW: 'addw', A.ARM_INS_VSUBW: 'subw', A.ARM_INS_VABA: 'aba', A.ARM_INS_VABDL: 'abdl', A.ARM_INS_VABAL: 'abal',
         A.ARM_INS_VSHL: 'shlr', A.ARM_INS_VQSHL: 'qshlr', A.ARM_INS_VRSHL: 'rshlr', A.ARM_INS_VQRSHL: 'qrshlr'}
NEON2 = {A.ARM_INS_VABS: 'abs', A.ARM_INS_VNEG: 'neg', A.ARM_INS_VMVN: 'mvn', A.ARM_INS_VMOVL: 'movl', A.ARM_INS_VMOVN: 'movn',
         A.ARM_INS_VREV16: 'rev16', A.ARM_INS_VREV32: 'rev32', A.ARM_INS_VREV64: 'rev64', A.ARM_INS_VRECPE: 'recpe',
         A.ARM_INS_VRSQRTE: 'rsqrte', A.ARM_INS_VCNT: 'cnt', A.ARM_INS_VCLZ: 'clz', A.ARM_INS_VZIP: 'zip', A.ARM_INS_VUZP: 'uzp',
         A.ARM_INS_VTRN: 'trn', A.ARM_INS_VSWP: 'swp', A.ARM_INS_VQMOVN: 'qmovn', A.ARM_INS_VQMOVUN: 'qmovun',
         A.ARM_INS_VPADDL: 'paddl', A.ARM_INS_VPADAL: 'padal', A.ARM_INS_VQABS: 'qabs', A.ARM_INS_VQNEG: 'qneg'}
NEON_SHIFT = {A.ARM_INS_VSHR: 'shr', A.ARM_INS_VSHL: 'shl', A.ARM_INS_VSRA: 'sra', A.ARM_INS_VRSHR: 'rshr', A.ARM_INS_VRSRA: 'rsra',
              A.ARM_INS_VSHRN: 'shrn', A.ARM_INS_VRSHRN: 'rshrn', A.ARM_INS_VSHLL: 'shll', A.ARM_INS_VQSHRN: 'qshrn',
              A.ARM_INS_VQSHRUN: 'qshrun', A.ARM_INS_VQRSHRN: 'qrshrn', A.ARM_INS_VQRSHRUN: 'qrshrun', A.ARM_INS_VSLI: 'sli',
              A.ARM_INS_VSRI: 'sri', A.ARM_INS_VQSHL: 'qshl', A.ARM_INS_VQSHLU: 'qshlu'}
VLD = {A.ARM_INS_VLD1: (1, 0), A.ARM_INS_VLD2: (2, 0), A.ARM_INS_VLD3: (3, 0), A.ARM_INS_VLD4: (4, 0),
       A.ARM_INS_VST1: (1, 1), A.ARM_INS_VST2: (2, 1), A.ARM_INS_VST3: (3, 1), A.ARM_INS_VST4: (4, 1)}


class FnEmitter:
    def __init__(self, prog, fn, names):
        self.p = prog
        self.im = prog.im
        self.fn = fn
        self.names = names
        self.gotos = set()
        self.ins = None
        self.unsupported = []
        self.used_imports = set()
        self.used_funcs = set()

    def R(self, name):
        if name == 'pc':
            return h(BASE + self.ins.pc)
        if name not in REG:
            raise Unsupported(f'reg {name}')
        return REG[name]

    def W(self, name):
        if name not in REG:
            raise Unsupported(f'write {name}')
        return REG[name]

    def pc_aligned(self):
        return BASE + (self.ins.pc & ~3)

    def shifted(self, x, stype, sval, sreg, carry):
        if stype == 0:
            return x, None
        s = SHIFT[stype]
        if s == 'RRX':
            return f'RRXi({x},cf)', f'({x}&1u)'
        amt = f'({self.R(sreg)}&0xffu)' if stype in SHIFT_REG else str(sval)
        return f'{s}i({x},{amt})', (f'{s}c({x},{amt},cf)' if carry else None)

    def src(self, op, carry=False):
        if op.kind == 'i':
            v = op.imm
            c = None
            if carry and v > 0xff:
                b = v & 0xff
                pats = {b, b | b << 16, b << 8 | b << 24, b * 0x01010101}
                if v not in pats:
                    c = f'{v >> 31}u'
            return h(v), c
        if op.kind != 'r':
            raise Unsupported('operand')
        return self.shifted(self.R(op.reg), op.stype, op.sval, op.sreg, carry)

    def cond(self):
        cc = self.ins.cc
        if cc in (A.ARM_CC_AL, A.ARM_CC_INVALID):
            return None
        return CONDS[cc]

    def branch(self, target, mode_thumb):
        fn = self.fn
        if fn.lo <= target < fn.hi and mode_thumb == fn.thumb and target in fn.insns:
            self.gotos.add(target)
            return [f'goto L{target:x};']
        kind = self.p.resolve_call(target, mode_thumb)
        if kind[0] == 'import':
            self.used_imports.add(kind[1])
            return [f'TAIL(H_{kind[1]});']
        t = kind[1]
        if self.p.is_code(t):
            self.used_funcs.add(t)
            return [f'TAIL(F_{t:x});']
        return [f'ITAIL({h(BASE + t + (1 if kind[2] else 0))});']

    def call(self, target, mode_thumb):
        ret = BASE + self.ins.addr + self.ins.size + (1 if self.fn.thumb else 0)
        kind = self.p.resolve_call(target, mode_thumb)
        out = [f'lr={h(ret)};']
        if kind[0] == 'import':
            name = kind[1]
            self.used_imports.add(name)
            if name in ('setjmp', '_setjmp', 'sigsetjmp'):
                out.append(f'SO; rt_setjmp(c, {h(ret)}); SI;')
                return out
            out.append(f'CALL(H_{name});')
            return out
        t = kind[1]
        if self.p.is_code(t):
            self.used_funcs.add(t)
            out.append(f'CALL(F_{t:x});')
        else:
            out.append(f'ICALL({h(BASE + t + (1 if kind[2] else 0))});')
        return out

    def jump_value(self, expr):
        ts = self.fn.jumps.get(self.ins.addr)
        if ts:
            for t in ts:
                self.gotos.add(t)
            cases = ' '.join(f'case {h(BASE + t)}: goto L{t:x};' for t in ts)
            return [f't1={expr};', f'switch (t1 & ~1u) {{ {cases} default: break; }}', 'ITAIL(t1);']
        return ['RET;'] if expr == 'lr' else [f'ITAIL({expr});']

    def ea(self, m, rest):
        if m.base == 'pc':
            base = h(self.pc_aligned() if self.fn.thumb else BASE + self.ins.pc)
        else:
            base = self.R(m.base)
        if rest is not None:
            return base, None
        off = None
        if m.index:
            ix = self.R(m.index)
            if m.lshift:
                ix = f'({ix}<<{m.lshift})'
            elif m.stype:
                ix, _ = self.shifted(ix, m.stype, m.sval, m.sreg, False)
            off = ('-' if m.sub else '+') + ix
        elif m.disp:
            off = f'{"-" if m.disp < 0 else "+"}{h(abs(m.disp))}'
        return base, off

    def post_offset(self, op):
        if op.kind == 'i':
            return ('-' if op.sub else '+') + h(op.imm)
        x, _ = self.shifted(self.R(op.reg), op.stype, op.sval, op.sreg, False)
        return ('-' if op.sub else '+') + x

    def mem_access(self, memop, rest):
        base, off = self.ea(memop, rest)
        addr = f'({base}{off})' if off else base
        pre = []
        post = []
        if rest is not None:
            pre.append(f't3={base};')
            post.append(f'{self.W(memop.base)}=t3{self.post_offset(rest)};')
        else:
            pre.append(f't3={addr};')
            if self.ins.wb and memop.base != 'pc':
                post.append(f'{self.W(memop.base)}=t3;')
        return pre, post

    def literal(self, memop):
        if memop.base != 'pc' or memop.index or not self.fn.thumb and False:
            return None
        a = (self.pc_aligned() if self.fn.thumb else BASE + self.ins.pc) + memop.disp - BASE
        if self.im.text_lo <= a and a + 8 <= self.im.text_hi:
            return a
        return None

    def body(self):
        ins = self.ins
        iid = ins.id
        ops = ins.ops
        if iid in NOPS:
            return []
        if iid in FENCES:
            return ['rt_fence();']
        if iid == A.ARM_INS_ADD and ins.addr in self.fn.tables:
            ts = self.fn.tables[ins.addr]
            for t in ts:
                self.gotos.add(t)
            cases = ' '.join(f'case {k}: goto L{t:x};' for k, t in enumerate(ts))
            return [f'switch ({self.R(ops[2].reg)}) {{ {cases} default: TRAP({h(ins.addr)},"table"); }}']
        if iid in ALU:
            return self.alu(ALU[iid])
        if iid in (A.ARM_INS_MOV, A.ARM_INS_MVN, A.ARM_INS_MOVS):
            return self.mov(iid == A.ARM_INS_MVN)
        if iid in (A.ARM_INS_CMP, A.ARM_INS_CMN, A.ARM_INS_TST, A.ARM_INS_TEQ):
            return self.compare(iid)
        if iid in (A.ARM_INS_LSL, A.ARM_INS_LSR, A.ARM_INS_ASR, A.ARM_INS_ROR):
            return self.shift(iid)
        if iid == A.ARM_INS_RRX:
            d = self.W(ops[0].reg)
            out = [f't0={self.R(ops[1].reg)};', f'{d}=RRXi(t0,cf);']
            if ins.uf:
                out.append(f'cf=t0&1u; NZ({d});')
            return out
        if iid == A.ARM_INS_MOVW:
            return [f'{self.W(ops[0].reg)}={h(ops[1].imm & 0xffff)};']
        if iid == A.ARM_INS_MOVT:
            d = self.W(ops[0].reg)
            return [f'{d}=({d}&0xffffu)|{h((ops[1].imm & 0xffff) << 16)};']
        if iid == A.ARM_INS_ADR:
            base = self.pc_aligned() if self.fn.thumb else BASE + ins.pc
            off = ops[1].imm
            if off & 0x80000000:
                off -= 1 << 32
            return [f'{self.W(ops[0].reg)}={h(base + off)};']
        if iid in (A.ARM_INS_MUL, A.ARM_INS_MLA, A.ARM_INS_MLS):
            return self.mul(iid)
        if iid in (A.ARM_INS_UMULL, A.ARM_INS_SMULL, A.ARM_INS_UMLAL, A.ARM_INS_SMLAL, A.ARM_INS_UMAAL):
            return self.mull(iid)
        if iid in (A.ARM_INS_SMMUL, A.ARM_INS_SMMLA, A.ARM_INS_SMMLS):
            a, b = self.R(ops[1].reg), self.R(ops[2].reg)
            p = f'((int64_t)(int32_t){a}*(int32_t){b})'
            if iid == A.ARM_INS_SMMLA:
                p = f'(((int64_t){self.R(ops[3].reg)}<<32)+{p})'
            elif iid == A.ARM_INS_SMMLS:
                p = f'(((int64_t){self.R(ops[3].reg)}<<32)-{p})'
            rnd = '+0x80000000ll' if 'r' in ins.mnem[5:6] else ''
            return [f'{self.W(ops[0].reg)}=(uint32_t)((uint64_t)({p}{rnd})>>32);']
        if iid in (A.ARM_INS_SMULBB, A.ARM_INS_SMULBT, A.ARM_INS_SMULTB, A.ARM_INS_SMULTT,
                   A.ARM_INS_SMLABB, A.ARM_INS_SMLABT, A.ARM_INS_SMLATB, A.ARM_INS_SMLATT):
            base = ins.mnem[:6]
            x, y = base[4], base[5]
            a = f'(int32_t)(int16_t)({self.R(ops[1].reg)}{">>16" if x == "t" else ""})'
            b = f'(int32_t)(int16_t)({self.R(ops[2].reg)}{">>16" if y == "t" else ""})'
            acc = f'+{self.R(ops[3].reg)}' if base.startswith('smla') else ''
            return [f'{self.W(ops[0].reg)}=(uint32_t)({a}*{b}){acc};']
        if iid in (A.ARM_INS_PKHBT, A.ARM_INS_PKHTB):
            x, _ = self.src(ops[2])
            n = self.R(ops[1].reg)
            if iid == A.ARM_INS_PKHBT:
                return [f'{self.W(ops[0].reg)}=({n}&0xffffu)|({x}&0xffff0000u);']
            return [f'{self.W(ops[0].reg)}=({n}&0xffff0000u)|({x}&0xffffu);']
        if iid in (A.ARM_INS_SDIV, A.ARM_INS_UDIV):
            d, a, b = self.W(ops[0].reg), self.R(ops[1].reg), self.R(ops[2].reg)
            if iid == A.ARM_INS_UDIV:
                return [f't0={a}; t1={b}; {d}=t1?t0/t1:0;']
            return [f't0={a}; t1={b}; {d}=t1==0?0:(t0==0x80000000u&&t1==0xffffffffu)?t0:(uint32_t)((int32_t)t0/(int32_t)t1);']
        if iid == A.ARM_INS_CLZ:
            return [f't0={self.R(ops[1].reg)}; {self.W(ops[0].reg)}=t0?__builtin_clz(t0):32;']
        if iid == A.ARM_INS_RBIT:
            return [f'{self.W(ops[0].reg)}=__builtin_bitreverse32({self.R(ops[1].reg)});']
        if iid == A.ARM_INS_REV:
            return [f'{self.W(ops[0].reg)}=__builtin_bswap32({self.R(ops[1].reg)});']
        if iid == A.ARM_INS_REV16:
            return [f't0={self.R(ops[1].reg)}; {self.W(ops[0].reg)}=((t0>>8)&0x00ff00ffu)|((t0<<8)&0xff00ff00u);']
        if iid == A.ARM_INS_REVSH:
            return [f't0={self.R(ops[1].reg)}; {self.W(ops[0].reg)}=(uint32_t)(int32_t)(int16_t)(((t0>>8)&0xff)|((t0&0xff)<<8));']
        if iid in (A.ARM_INS_UXTB, A.ARM_INS_UXTH, A.ARM_INS_SXTB, A.ARM_INS_SXTH, A.ARM_INS_UXTB16):
            return self.extend(iid, None)
        if iid in (A.ARM_INS_UXTAB, A.ARM_INS_UXTAH, A.ARM_INS_SXTAB, A.ARM_INS_SXTAH):
            return self.extend(iid, ops[1])
        if iid in (A.ARM_INS_UBFX, A.ARM_INS_SBFX):
            d, n, lsb, w = self.W(ops[0].reg), self.R(ops[1].reg), ops[2].imm, ops[3].imm
            if iid == A.ARM_INS_UBFX:
                m = (1 << w) - 1
                return [f'{d}=({n}>>{lsb})&{h(m)};']
            return [f'{d}=(uint32_t)((int32_t)({n}<<{32 - lsb - w})>>{32 - w});']
        if iid == A.ARM_INS_BFC:
            d, lsb, w = self.W(ops[0].reg), ops[1].imm, ops[2].imm
            return [f'{d}&={h(~(((1 << w) - 1) << lsb))};']
        if iid == A.ARM_INS_BFI:
            d, n, lsb, w = self.W(ops[0].reg), self.R(ops[1].reg), ops[2].imm, ops[3].imm
            m = (1 << w) - 1
            return [f'{d}=({d}&{h(~(m << lsb))})|(({n}&{h(m)})<<{lsb});']
        if iid in (A.ARM_INS_USAT, A.ARM_INS_SSAT):
            d, bits = self.W(ops[0].reg), ops[1].imm
            x, _ = self.src(ops[2])
            if iid == A.ARM_INS_USAT:
                return [f'{{int32_t _x=(int32_t){x}; int64_t _m={(1 << bits) - 1}; {d}=_x<0?0:_x>_m?(uint32_t)_m:(uint32_t)_x;}}']
            return [f'{{int32_t _x=(int32_t){x}; int64_t _m={(1 << (bits - 1)) - 1}; {d}=_x>_m?(uint32_t)_m:_x<-_m-1?(uint32_t)(-_m-1):(uint32_t)_x;}}']
        if iid in LOADS or iid in STORES:
            return self.loadstore(iid)
        if iid in (A.ARM_INS_LDRD, A.ARM_INS_STRD):
            return self.dual(iid == A.ARM_INS_STRD)
        if iid in (A.ARM_INS_LDREX, A.ARM_INS_LDREXB, A.ARM_INS_LDREXH, A.ARM_INS_LDREXD):
            size = {A.ARM_INS_LDREX: 4, A.ARM_INS_LDREXB: 1, A.ARM_INS_LDREXH: 2, A.ARM_INS_LDREXD: 8}[iid]
            m = ops[-1]
            base, off = self.ea(m, None)
            out = [f't3={base}{off or ""};', f'rt_ldrex(c,t3,{size});']
            if size == 8:
                out.append(f'{self.W(ops[0].reg)}=(uint32_t)c->ex_val; {self.W(ops[1].reg)}=(uint32_t)(c->ex_val>>32);')
            else:
                out.append(f'{self.W(ops[0].reg)}=(uint32_t)c->ex_val;')
            return out
        if iid in (A.ARM_INS_STREX, A.ARM_INS_STREXB, A.ARM_INS_STREXH, A.ARM_INS_STREXD):
            size = {A.ARM_INS_STREX: 4, A.ARM_INS_STREXB: 1, A.ARM_INS_STREXH: 2, A.ARM_INS_STREXD: 8}[iid]
            m = ops[-1]
            base, off = self.ea(m, None)
            if size == 8:
                val = f'((uint64_t){self.R(ops[2].reg)}<<32|{self.R(ops[1].reg)})'
            else:
                val = self.R(ops[1].reg)
            return [f't3={base}{off or ""};', f'{self.W(ops[0].reg)}=rt_strex(c,t3,{val},{size});']
        if iid == A.ARM_INS_CLREX:
            return ['c->ex_live=0;']
        if iid in LDM or iid in (A.ARM_INS_PUSH, A.ARM_INS_POP):
            return self.ldm(iid)
        if iid in (A.ARM_INS_B,):
            t = ops[-1].imm
            return self.branch(t, self.fn.thumb)
        if iid in (A.ARM_INS_CBZ, A.ARM_INS_CBNZ):
            r = self.R(ops[0].reg)
            t = ops[1].imm
            test = f'{r}==0' if iid == A.ARM_INS_CBZ else f'{r}!=0'
            return [f'if ({test}) {{ {" ".join(self.branch(t, self.fn.thumb))} }}']
        if iid in (A.ARM_INS_BL, A.ARM_INS_BLX):
            if ops[0].kind == 'i':
                tm = self.fn.thumb if iid == A.ARM_INS_BL else not self.fn.thumb
                return self.call(ops[0].imm, tm)
            r = self.R(ops[0].reg)
            ret = BASE + ins.addr + ins.size + (1 if self.fn.thumb else 0)
            return [f't0={r};', f'lr={h(ret)};', 'ICALL(t0);']
        if iid == A.ARM_INS_BX:
            return self.jump_value(self.R(ops[0].reg))
        if iid in (A.ARM_INS_TBB, A.ARM_INS_TBH):
            ts = self.fn.tables.get(ins.addr)
            if ts is None:
                raise Unsupported('table')
            ix = self.R(ops[0].index)
            cases = ' '.join(f'case {k}: goto L{t:x};' for k, t in enumerate(ts))
            for t in ts:
                self.gotos.add(t)
            return [f'switch ({ix}) {{ {cases} default: TRAP({h(ins.addr)},"table"); }}']
        if iid == A.ARM_INS_SVC:
            return [f'SO; rt_svc(c,{h(ops[0].imm)}); SI;']
        if iid in (A.ARM_INS_UDF, A.ARM_INS_BKPT):
            return [f'TRAP({h(ins.addr)},"{ins.mnem}");']
        if iid == A.ARM_INS_MRC:
            if ins.opstr.replace(' ', '') .startswith('p15,#0,') and ins.opstr.replace(' ', '').endswith(',c13,c0,#3'):
                return [f'{self.W(ops[2].reg)}=c->tls;']
            raise Unsupported('mrc')
        if iid == A.ARM_INS_MRS:
            return [f'{self.W(ops[0].reg)}=(n<<31)|(z<<30)|(cf<<29)|(v<<28);']
        if iid == A.ARM_INS_MSR:
            if not ins.opstr.lower().startswith(('apsr_nzcv', 'cpsr_f', 'apsr_nzcvq')):
                raise Unsupported('msr')
            r = self.R(ops[-1].reg)
            return [f't0={r}; n=t0>>31; z=(t0>>30)&1; cf=(t0>>29)&1; v=(t0>>28)&1;']
        if iid == A.ARM_INS_FMSTAT or iid == A.ARM_INS_VMRS:
            if iid == A.ARM_INS_FMSTAT or ops[0].kind == 'r' and ops[0].reg == 'apsr_nzcv':
                return ['n=c->fpscr>>31; z=(c->fpscr>>30)&1; cf=(c->fpscr>>29)&1; v=(c->fpscr>>28)&1;']
            return [f'{self.W(ops[0].reg)}=c->fpscr;']
        if iid == A.ARM_INS_VMSR:
            return [f'c->fpscr={self.R(ops[-1].reg)};']
        return self.vfp()

    def alu(self, op):
        ins = self.ins
        ops = ins.ops
        if len(ops) == 2:
            rd, rn, o2 = ops[0], ops[0], ops[1]
        else:
            rd, rn, o2 = ops[0], ops[1], ops[2]
        if rn.kind != 'r':
            raise Unsupported('alu rn')
        if rn.reg == 'pc' and self.fn.thumb and o2.kind == 'i':
            a = h(self.pc_aligned())
        else:
            a = self.R(rn.reg)
        logical = op in ('and', 'orr', 'eor', 'bic', 'orn')
        b, bc = self.src(o2, carry=logical and ins.uf)
        out = [f't0={a};', f't1={b};']
        if logical and ins.uf and bc:
            out.append(f't2={bc};')
        dst = 't0' if rd.reg == 'pc' else self.W(rd.reg)
        if op in LOGICAL:
            out.append(f'{dst}=t0{LOGICAL[op]}t1;')
        elif op == 'bic':
            out.append(f'{dst}=t0&~t1;')
        elif op == 'orn':
            out.append(f'{dst}=t0|~t1;')
        elif ins.uf:
            f = {'add': 'ADDF(%s,t0,t1)', 'adc': 'ADCF(%s,t0,t1,cf)', 'sub': 'SUBF(%s,t0,t1)', 'sbc': 'SBCF(%s,t0,t1)',
                 'rsb': 'SUBF(%s,t1,t0)', 'rsc': 'SBCF(%s,t1,t0)'}[op]
            out.append(f % dst + ';')
            if rd.reg == 'pc':
                raise Unsupported('flag pc')
            return out
        else:
            e = {'add': 't0+t1', 'adc': 't0+t1+cf', 'sub': 't0-t1', 'sbc': 't0-t1-(cf^1u)', 'rsb': 't1-t0', 'rsc': 't1-t0-(cf^1u)'}[op]
            out.append(f'{dst}={e};')
        if logical and ins.uf:
            out.append(f'NZ({dst});')
            if bc:
                out.append('cf=t2;')
        if rd.reg == 'pc':
            out += self.jump_value('t0')
        return out

    def mov(self, neg):
        ins = self.ins
        rd, o2 = ins.ops[0], ins.ops[1]
        b, bc = self.src(o2, carry=ins.uf)
        if rd.reg == 'pc':
            if o2.kind == 'r' and o2.reg == 'lr' and not o2.stype and not neg:
                return ['RET;']
            return [f't0={"~" if neg else ""}{b};'] + self.jump_value('t0')
        d = self.W(rd.reg)
        out = []
        if ins.uf and bc:
            out.append(f't2={bc};')
        out.append(f'{d}={"~" if neg else ""}{b};')
        if ins.uf:
            out.append(f'NZ({d});')
            if bc:
                out.append('cf=t2;')
        return out

    def compare(self, iid):
        ins = self.ins
        a = self.R(ins.ops[0].reg)
        logical = iid in (A.ARM_INS_TST, A.ARM_INS_TEQ)
        b, bc = self.src(ins.ops[1], carry=logical)
        if iid == A.ARM_INS_CMP:
            return [f'SUBF(t0,{a},{b});']
        if iid == A.ARM_INS_CMN:
            return [f'ADDF(t0,{a},{b});']
        out = []
        if bc:
            out.append(f't2={bc};')
        out.append(f't0={a}{"&" if iid == A.ARM_INS_TST else "^"}{b}; NZ(t0);')
        if bc:
            out.append('cf=t2;')
        return out

    def shift(self, iid):
        ins = self.ins
        ops = ins.ops
        s = {A.ARM_INS_LSL: 'LSL', A.ARM_INS_LSR: 'LSR', A.ARM_INS_ASR: 'ASR', A.ARM_INS_ROR: 'ROR'}[iid]
        if len(ops) == 2 and ops[1].kind == 'r' and ops[1].stype:
            return self.mov(False)
        if len(ops) == 2:
            rd, rm, amt = ops[0], ops[0], ops[1]
        else:
            rd, rm, amt = ops[0], ops[1], ops[2]
        x = self.R(rm.reg)
        a = str(amt.imm) if amt.kind == 'i' else f'({self.R(amt.reg)}&0xffu)'
        d = self.W(rd.reg)
        out = [f't0={x}; t1={a};']
        if ins.uf:
            out.append(f't2={s}c(t0,t1,cf);')
        out.append(f'{d}={s}i(t0,t1);')
        if ins.uf:
            out.append(f'NZ({d}); cf=t2;')
        return out

    def mul(self, iid):
        ins = self.ins
        ops = ins.ops
        if iid == A.ARM_INS_MUL:
            if len(ops) == 2:
                d, a, b = ops[0], ops[1], ops[0]
            else:
                d, a, b = ops[0], ops[1], ops[2]
            e = f'{self.R(a.reg)}*{self.R(b.reg)}'
        else:
            d = ops[0]
            p = f'{self.R(ops[1].reg)}*{self.R(ops[2].reg)}'
            acc = self.R(ops[3].reg)
            e = f'{acc}+{p}' if iid == A.ARM_INS_MLA else f'{acc}-{p}'
        out = [f'{self.W(d.reg)}={e};']
        if ins.uf:
            out.append(f'NZ({self.W(d.reg)});')
        return out

    def mull(self, iid):
        ins = self.ins
        ops = ins.ops
        lo, hi = self.W(ops[0].reg), self.W(ops[1].reg)
        a, b = self.R(ops[2].reg), self.R(ops[3].reg)
        if iid in (A.ARM_INS_UMULL, A.ARM_INS_UMLAL, A.ARM_INS_UMAAL):
            p = f'(uint64_t){a}*(uint64_t){b}'
        else:
            p = f'(uint64_t)((int64_t)(int32_t){a}*(int64_t)(int32_t){b})'
        if iid in (A.ARM_INS_UMLAL, A.ARM_INS_SMLAL):
            p = f'(((uint64_t){hi}<<32)|{lo})+{p}'
        elif iid == A.ARM_INS_UMAAL:
            p = f'(uint64_t){hi}+(uint64_t){lo}+{p}'
        out = [f'u0={p};', f'{lo}=(uint32_t)u0; {hi}=(uint32_t)(u0>>32);']
        if ins.uf:
            out.append(f'n=(uint32_t)(u0>>63); z=u0==0;')
        return out

    def extend(self, iid, add):
        ins = self.ins
        ops = ins.ops
        d = self.W(ops[0].reg)
        m = ops[-1]
        x = self.R(m.reg)
        if m.stype:
            x = f'RORi({x},{m.sval})'
        e = {A.ARM_INS_UXTB: f'({x}&0xffu)', A.ARM_INS_UXTH: f'({x}&0xffffu)',
             A.ARM_INS_SXTB: f'(uint32_t)(int32_t)(int8_t){x}', A.ARM_INS_SXTH: f'(uint32_t)(int32_t)(int16_t){x}',
             A.ARM_INS_UXTB16: f'({x}&0x00ff00ffu)',
             A.ARM_INS_UXTAB: f'({x}&0xffu)', A.ARM_INS_UXTAH: f'({x}&0xffffu)',
             A.ARM_INS_SXTAB: f'(uint32_t)(int32_t)(int8_t){x}', A.ARM_INS_SXTAH: f'(uint32_t)(int32_t)(int16_t){x}'}[iid]
        if add is not None:
            e = f'{self.R(add.reg)}+{e}'
        return [f'{d}={e};']

    def loadstore(self, iid):
        ins = self.ins
        ops = ins.ops
        rt = ops[0]
        memi = next(i for i, o in enumerate(ops) if o.kind == 'm')
        m = ops[memi]
        rest = ops[memi + 1] if len(ops) > memi + 1 else None
        if iid in LOADS:
            fn, size = LOADS[iid]
            lit = self.literal(m) if rest is None else None
            if lit is not None and rt.reg != 'pc':
                v = {4: self.im.u32, 2: self.im.u16, 1: lambda a: self.im.mem[a]}[size](lit)
                if fn == 'LDS8':
                    v = v - 256 if v & 0x80 else v
                if fn == 'LDS16':
                    v = v - 65536 if v & 0x8000 else v
                return [f'{self.W(rt.reg)}={h(v)};']
            pre, post = self.mem_access(m, rest)
            if rt.reg == 'pc':
                return pre + [f't0={fn}(t3);'] + post + (['RET;'] if m.base == 'sp' and rest is not None else ['ITAIL(t0);'])
            return pre + [f't0={fn}(t3);'] + post + [f'{self.W(rt.reg)}=t0;']
        fn, size = STORES[iid]
        pre, post = self.mem_access(m, rest)
        return pre + [f'{fn}(t3,{self.R(rt.reg)});'] + post

    def dual(self, store):
        ins = self.ins
        ops = ins.ops
        r1, r2, m = ops[0], ops[1], ops[2]
        rest = ops[3] if len(ops) > 3 else None
        if not store and rest is None:
            lit = self.literal(m)
            if lit is not None:
                return [f'{self.W(r1.reg)}={h(self.im.u32(lit))}; {self.W(r2.reg)}={h(self.im.u32(lit + 4))};']
        pre, post = self.mem_access(m, rest)
        if store:
            return pre + [f'ST32(t3,{self.R(r1.reg)}); ST32(t3+4,{self.R(r2.reg)});'] + post
        return pre + ['t0=LD32(t3); t1=LD32(t3+4);'] + post + [f'{self.W(r1.reg)}=t0; {self.W(r2.reg)}=t1;']

    def ldm(self, iid):
        ins = self.ins
        ops = ins.ops
        if iid == A.ARM_INS_PUSH:
            mode, store, base, regs, wb = 'db', 1, 'sp', ops, True
        elif iid == A.ARM_INS_POP:
            mode, store, base, regs, wb = 'ia', 0, 'sp', ops, True
        else:
            mode, store = LDM[iid]
            base, regs, wb = ops[0].reg, ops[1:], ins.wb
        names = [o.reg for o in regs]
        k = len(names)
        b = self.R(base)
        start = {'ia': f'{b}', 'ib': f'{b}+4', 'db': f'{b}-{4 * k}', 'da': f'{b}-{4 * k - 4}'}[mode]
        newb = {'ia': f'{b}+{4 * k}', 'ib': f'{b}+{4 * k}', 'db': f'{b}-{4 * k}', 'da': f'{b}-{4 * k}'}[mode]
        out = [f't3={start};', f't2={newb};']
        if store:
            for i, r in enumerate(names):
                out.append(f'ST32(t3+{4 * i},{self.R(r)});')
            if wb:
                out.append(f'{self.W(base)}=t2;')
            return out
        has_pc = 'pc' in names
        for i, r in enumerate(names):
            if r == 'pc':
                out.append(f't0=LD32(t3+{4 * i});')
            elif r == base:
                out.append(f't1=LD32(t3+{4 * i});')
            else:
                out.append(f'{self.W(r)}=LD32(t3+{4 * i});')
        if wb and base not in names:
            out.append(f'{self.W(base)}=t2;')
        if base in names:
            out.append(f'{self.W(base)}=t1;')
        if has_pc and 'sp' in names:
            out.append('JMP(t0);')
        elif has_pc:
            out.append('RET;' if base == 'sp' else 'ITAIL(t0);')
        return out

    def vreg(self, name, kind=None):
        k = regclass(name)
        i = vidx(name)
        if k == 's':
            return f'c->x.f[{i}]' if kind != 'raw' else f'c->x.s[{i}]'
        if k == 'd':
            return f'c->x.df[{i}]' if kind != 'raw' else f'c->x.d[{i}]'
        raise Unsupported(f'vreg {name}')

    def vfp(self):
        ins = self.ins
        iid = ins.id
        ops = ins.ops
        names = [o.reg if o.kind == 'r' else None for o in ops]
        classes = [regclass(n) if n else ops[i].kind for i, n in enumerate(names)]
        dt = ins.dt
        if iid in (A.ARM_INS_VLDR, A.ARM_INS_VSTR):
            r, m = ops[0], ops[1]
            k = regclass(r.reg)
            if iid == A.ARM_INS_VLDR:
                lit = self.literal(m)
                if lit is not None:
                    if k == 's':
                        return [f'c->x.s[{vidx(r.reg)}]={h(self.im.u32(lit))};']
                    v = self.im.u32(lit) | self.im.u32(lit + 4) << 32
                    return [f'c->x.d[{vidx(r.reg)}]=0x{v:x}ull;']
            base, off = self.ea(m, None)
            a = f'{base}{off or ""}'
            if k == 's':
                return [f'c->x.s[{vidx(r.reg)}]=LD32({a});'] if iid == A.ARM_INS_VLDR else [f'ST32({a},c->x.s[{vidx(r.reg)}]);']
            if k == 'd':
                return [f'c->x.d[{vidx(r.reg)}]=LD64({a});'] if iid == A.ARM_INS_VLDR else [f'ST64({a},c->x.d[{vidx(r.reg)}]);']
            raise Unsupported('vldr')
        if iid in (A.ARM_INS_VPUSH, A.ARM_INS_VPOP, A.ARM_INS_VLDMIA, A.ARM_INS_VLDMDB, A.ARM_INS_VSTMIA, A.ARM_INS_VSTMDB):
            if iid in (A.ARM_INS_VPUSH, A.ARM_INS_VPOP):
                base, regs, wb = 'sp', ops, True
                mode = 'db' if iid == A.ARM_INS_VPUSH else 'ia'
                store = iid == A.ARM_INS_VPUSH
            else:
                base, regs, wb = ops[0].reg, ops[1:], ins.wb
                mode = 'ia' if iid in (A.ARM_INS_VLDMIA, A.ARM_INS_VSTMIA) else 'db'
                store = iid in (A.ARM_INS_VSTMIA, A.ARM_INS_VSTMDB)
            size = sum(vbytes(o.reg) for o in regs)
            b = self.R(base)
            out = [f't3={b}{"-" + str(size) if mode == "db" else ""};']
            off = 0
            for o in regs:
                k = regclass(o.reg)
                i = vidx(o.reg)
                if k == 's':
                    out.append(f'ST32(t3+{off},c->x.s[{i}]);' if store else f'c->x.s[{i}]=LD32(t3+{off});')
                else:
                    out.append(f'ST64(t3+{off},c->x.d[{i}]);' if store else f'c->x.d[{i}]=LD64(t3+{off});')
                off += vbytes(o.reg)
            if wb:
                out.append(f'{self.W(base)}={b}{"-" if mode == "db" else "+"}{size};')
            return out
        m0 = ins.mnem.split('.')[0]
        if m0.startswith('vmov') and iid not in (A.ARM_INS_VMOVL, A.ARM_INS_VMOVN, A.ARM_INS_VMOVX, A.ARM_INS_VQMOVN, A.ARM_INS_VQMOVUN):
            return self.vmov(ops, classes, dt)
        if iid in (A.ARM_INS_VORR, A.ARM_INS_VBIC, A.ARM_INS_VMVN) and len(ops) == 2 and classes[1] == 'i':
            es = esize(ins) or 4
            v = ops[1].imm
            kind = {A.ARM_INS_VORR: 0, A.ARM_INS_VBIC: 1, A.ARM_INS_VMVN: 2}[iid]
            return [f'nv_imm(c,{voff(ops[0].reg)},{vbytes(ops[0].reg)},{es},{h(v)},{kind});']
        if iid in VFP_BIN and len(ops) == 3 and classes[0] in 'sd' and (classes[0] == 's' or 'f64' in dt) and all(o.vidx < 0 for o in ops):
            d, a, b = (self.vreg(o.reg) for o in ops)
            return [f'{d}={a}{VFP_BIN[iid]}{b};']
        scalar = classes and classes[0] in 'sd' and (classes[0] == 's' or 'f64' in dt)
        if scalar and iid in (A.ARM_INS_VNMUL, A.ARM_INS_VMLA, A.ARM_INS_VMLS, A.ARM_INS_VNMLA, A.ARM_INS_VNMLS, A.ARM_INS_VFMA, A.ARM_INS_VFMS, A.ARM_INS_VFNMA, A.ARM_INS_VFNMS):
            d, a, b = (self.vreg(o.reg) for o in ops)
            fma = 'fma' if classes[0] == 'd' else 'fmaf'
            e = {A.ARM_INS_VNMUL: f'-({a}*{b})', A.ARM_INS_VMLA: f'{d}+({a}*{b})', A.ARM_INS_VMLS: f'{d}-({a}*{b})',
                 A.ARM_INS_VNMLA: f'-{d}-({a}*{b})', A.ARM_INS_VNMLS: f'-{d}+({a}*{b})',
                 A.ARM_INS_VFMA: f'__builtin_{fma}({a},{b},{d})', A.ARM_INS_VFMS: f'__builtin_{fma}(-{a},{b},{d})',
                 A.ARM_INS_VFNMA: f'__builtin_{fma}(-{a},{b},-{d})', A.ARM_INS_VFNMS: f'__builtin_{fma}({a},{b},-{d})'}[iid]
            return [f'{d}={e};']
        if scalar and iid in (A.ARM_INS_VNEG, A.ARM_INS_VABS, A.ARM_INS_VSQRT) and len(ops) == 2:
            d, a = self.vreg(ops[0].reg), self.vreg(ops[1].reg)
            dbl = classes[0] == 'd'
            e = {A.ARM_INS_VNEG: f'-{a}', A.ARM_INS_VABS: f'__builtin_fabs{"" if dbl else "f"}({a})',
                 A.ARM_INS_VSQRT: f'__builtin_sqrt{"" if dbl else "f"}({a})'}[iid]
            return [f'{d}={e};']
        if iid in (A.ARM_INS_VCMP, A.ARM_INS_VCMPE) and classes[0] in 'sd':
            a = self.vreg(ops[0].reg)
            b = self.vreg(ops[1].reg) if classes[1] in 'sd' else '0'
            f = 'fp_cmp64' if classes[0] == 'd' else 'fp_cmp32'
            return [f'c->fpscr=(c->fpscr&0x0fffffffu)|({f}({a},{b})<<28);']
        if iid == A.ARM_INS_VCVT:
            return self.vcvt(ops, classes, dt)
        if iid == A.ARM_INS_VDUP:
            es = esize(ins)
            d = ops[0].reg
            if classes[1] == 'r':
                return [f'nv_dup_r(c,{voff(d)},{vbytes(d)},{es},{self.R(ops[1].reg)});']
            src = voff(ops[1].reg) + ops[1].vidx * es
            return [f'nv_dup(c,{voff(d)},{vbytes(d)},{es},{src});']
        if iid in VLD:
            return self.vld(iid)
        if iid == A.ARM_INS_VEXT:
            d, n, m = ops[0].reg, ops[1].reg, ops[2].reg
            return [f'nv_ext(c,{voff(d)},{voff(n)},{voff(m)},{vbytes(d)},{ops[3].imm * esize(ins)});']
        if iid in (A.ARM_INS_VTBL, A.ARM_INS_VTBX):
            d = ops[0].reg
            tbl = [o.reg for o in ops[1:-1]]
            m = ops[-1].reg
            return [f'nv_tbl(c,{voff(d)},{voff(tbl[0])},{len(tbl)},{voff(m)},{1 if iid == A.ARM_INS_VTBX else 0});']
        if all(c in 'dq' for c in classes) and classes:
            es = esize(ins) or 4
            et = etype(ins)
            if iid in NEON3 and len(ops) == 3:
                d, n, m = ops[0], ops[1], ops[2]
                mo = voff(m.reg) + (m.vidx * es if m.vidx >= 0 else 0)
                return [f'nv3(c,NV_{NEON3[iid].upper()},\'{et}\',{es},{voff(d.reg)},{voff(n.reg)},{mo},{vbytes(d.reg)},{1 if m.vidx >= 0 else 0},{vbytes(n.reg)});']
            if iid in NEON2 and len(ops) == 2:
                d, m = ops[0], ops[1]
                return [f'nv2(c,NV_{NEON2[iid].upper()},\'{et}\',{es},{voff(d.reg)},{voff(m.reg)},{vbytes(d.reg)},{vbytes(m.reg)});']
        if iid in (A.ARM_INS_VCEQ, A.ARM_INS_VCGT, A.ARM_INS_VCGE, A.ARM_INS_VCLT, A.ARM_INS_VCLE) and len(ops) == 3 and classes[0] in 'dq' and classes[1] in 'dq' and classes[2] in 'if':
            es = esize(ins) or 4
            return [f'nv_cmpz(c,NV_{NEON3[iid].upper()},\'{etype(ins)}\',{es},{voff(ops[0].reg)},{voff(ops[1].reg)},{vbytes(ops[0].reg)});']
        if iid in NEON_SHIFT and len(ops) == 3 and classes[2] == 'i' and classes[0] in 'dq':
            es = esize(ins) or 4
            d, m = ops[0], ops[1]
            return [f'nvs(c,NV_{NEON_SHIFT[iid].upper()},\'{etype(ins)}\',{es},{voff(d.reg)},{voff(m.reg)},{ops[2].imm},{vbytes(d.reg)},{vbytes(m.reg)});']
        if iid in (A.ARM_INS_VMUL, A.ARM_INS_VADD, A.ARM_INS_VSUB, A.ARM_INS_VMLA, A.ARM_INS_VMLS) and classes[0] in 'dq':
            pass
        raise Unsupported(f'vfp {ins.mnem}')

    def vmov(self, ops, classes, dt):
        sig = ''.join(classes)
        o = ops
        if sig == 'sr':
            return [f'c->x.s[{vidx(o[0].reg)}]={self.R(o[1].reg)};']
        if sig == 'rs':
            return [f'{self.W(o[0].reg)}=c->x.s[{vidx(o[1].reg)}];']
        if sig == 'drr':
            return [f'c->x.d[{vidx(o[0].reg)}]=((uint64_t){self.R(o[2].reg)}<<32)|{self.R(o[1].reg)};']
        if sig == 'rrd':
            i = vidx(o[2].reg)
            return [f'u0=c->x.d[{i}]; {self.W(o[0].reg)}=(uint32_t)u0; {self.W(o[1].reg)}=(uint32_t)(u0>>32);']
        if sig == 'ssrr':
            return [f'c->x.s[{vidx(o[0].reg)}]={self.R(o[2].reg)}; c->x.s[{vidx(o[1].reg)}]={self.R(o[3].reg)};']
        if sig == 'rrss':
            return [f'{self.W(o[0].reg)}=c->x.s[{vidx(o[2].reg)}]; {self.W(o[1].reg)}=c->x.s[{vidx(o[3].reg)}];']
        if sig == 'ss':
            return [f'c->x.s[{vidx(o[0].reg)}]=c->x.s[{vidx(o[1].reg)}];']
        if sig == 'dd' and o[0].vidx < 0 and o[1].vidx < 0:
            return [f'c->x.d[{vidx(o[0].reg)}]=c->x.d[{vidx(o[1].reg)}];']
        if sig == 'qq':
            a, b = vidx(o[0].reg), vidx(o[1].reg)
            return [f'c->x.d[{2 * a}]=c->x.d[{2 * b}]; c->x.d[{2 * a + 1}]=c->x.d[{2 * b + 1}];']
        if sig == 'sf':
            return [f'c->x.s[{vidx(o[0].reg)}]={h(struct.unpack("<I", struct.pack("<f", o[1].fp))[0])};']
        if sig == 'df' and 'f64' in dt:
            v = struct.unpack('<Q', struct.pack('<d', o[1].fp))[0]
            return [f'c->x.d[{vidx(o[0].reg)}]=0x{v:x}ull;']
        if sig in ('df', 'qf'):
            bits = struct.unpack('<I', struct.pack('<f', o[1].fp))[0]
            return [f'nv_dup_r(c,{voff(o[0].reg)},{vbytes(o[0].reg)},4,{h(bits)});']
        if sig in ('di', 'qi'):
            es = esize(self.ins) or 4
            v = o[1].imm
            if es == 8:
                if 'i64' in dt:
                    v = int(''.join('ff' if (o[1].imm >> i) & 1 else '00' for i in range(7, -1, -1)), 16) if o[1].imm < 256 else o[1].imm
                return [f'nv_dup_r64(c,{voff(o[0].reg)},{vbytes(o[0].reg)},0x{v:x}ull);']
            return [f'nv_dup_r(c,{voff(o[0].reg)},{vbytes(o[0].reg)},{es},{h(v)});']
        if sig == 'dr' and o[0].vidx >= 0:
            es = esize(self.ins) or 4
            off = voff(o[0].reg) + o[0].vidx * es
            st = {1: 'b', 2: 'h', 4: 's'}[es]
            return [f'c->x.{st}[{off // es}]={self.R(o[1].reg)};']
        if sig == 'rd' and o[1].vidx >= 0:
            es = esize(self.ins) or 4
            off = voff(o[1].reg) + o[1].vidx * es
            signed = any(d.startswith('s') for d in dt)
            st = {1: 'sb' if signed else 'b', 2: 'sh' if signed else 'h', 4: 's'}[es]
            return [f'{self.W(o[0].reg)}=(uint32_t)c->x.{st}[{off // es}];']
        raise Unsupported(f'vmov {sig}')

    def vcvt(self, ops, classes, dt):
        if len(dt) != 2:
            raise Unsupported('vcvt dt')
        to, fr = dt
        if classes[0] in 'dq' and not (classes[0] == 'd' and ('f64' in dt)):
            if len(ops) == 2:
                return [f'nv_cvt(c,"{to}{fr}",{voff(ops[0].reg)},{voff(ops[1].reg)},{vbytes(ops[0].reg)},0);']
            return [f'nv_cvt(c,"{to}{fr}",{voff(ops[0].reg)},{voff(ops[1].reg)},{vbytes(ops[0].reg)},{ops[2].imm});']
        d, s = ops[0].reg, ops[1].reg
        di, si = vidx(d), vidx(s)
        if len(ops) == 3:
            fb = ops[2].imm
            if to in ('f32', 'f64'):
                tgt = f'c->x.f[{di}]' if to == 'f32' else f'c->x.df[{di}]'
                src = f'c->x.s[{si}]' if fr in ('s32', 'u32') else f'c->x.s[{si}]&0xffffu' if fr == 'u16' else f'(uint32_t)(int32_t)(int16_t)c->x.s[{si}]'
                fn = 'fp_fix_to_f32' if to == 'f32' else 'fp_fix_to_f64'
                return [f'{tgt}={fn}({src},{1 if fr[0] == "s" else 0},{fb});']
            srcv = f'c->x.f[{si}]' if fr == 'f32' else f'c->x.df[{si}]'
            return [f'c->x.s[{di}]=fp_f_to_fix({srcv},{1 if to[0] == "s" else 0},{fb});' if d[0] == 's' else f'c->x.d[{di}]=fp_f_to_fix({srcv},{1 if to[0] == "s" else 0},{fb});']
        conv = {
            ('f64', 'f32'): f'c->x.df[{di}]=(double)c->x.f[{si}];',
            ('f32', 'f64'): f'c->x.f[{di}]=(float)c->x.df[{si}];',
            ('f32', 's32'): f'c->x.f[{di}]=(float)c->x.si[{si}];',
            ('f32', 'u32'): f'c->x.f[{di}]=(float)c->x.s[{si}];',
            ('f64', 's32'): f'c->x.df[{di}]=(double)c->x.si[{si}];',
            ('f64', 'u32'): f'c->x.df[{di}]=(double)c->x.s[{si}];',
            ('s32', 'f32'): f'c->x.si[{di}]=fp_s32(c->x.f[{si}]);',
            ('u32', 'f32'): f'c->x.s[{di}]=fp_u32(c->x.f[{si}]);',
            ('s32', 'f64'): f'c->x.si[{di}]=fp_s32(c->x.df[{si}]);',
            ('u32', 'f64'): f'c->x.s[{di}]=fp_u32(c->x.df[{si}]);',
        }.get((to, fr))
        if conv is None:
            raise Unsupported(f'vcvt {to}.{fr}')
        return [conv]

    def vld(self, iid):
        ins = self.ins
        ops = ins.ops
        k, store = VLD[iid]
        es = esize(ins) or 1
        regs = [o for o in ops if o.kind == 'r' and regclass(o.reg) == 'd']
        memi = next(i for i, o in enumerate(ops) if o.kind == 'm')
        m = ops[memi]
        rest = ops[memi + 1] if len(ops) > memi + 1 else None
        base = self.R(m.base)
        offs = [voff(r.reg) for r in regs]
        lane = regs[0].vidx
        if lane < 0:
            found = re.search(r'\bd\d+\[(\d+)\]', ins.opstr)
            if found:
                lane = int(found.group(1))
        rep = '[]' in ins.opstr
        if rep:
            mode = 2
        elif lane >= 0:
            mode = 1
        else:
            mode = 0
        if mode == 0:
            total = 8 * len(regs)
        else:
            total = es * k
        arr = '{' + ','.join(str(x) for x in offs) + '}'
        out = [f't3={base};', f'{{ static const uint16_t _o[]={arr}; nv_ldst(c,t3,{k},{es},_o,{len(offs)},{mode},{max(lane, 0)},{store}); }}']
        if rest is not None and rest.kind == 'r':
            out.append(f'{self.W(m.base)}=t3+{self.R(rest.reg)};')
        elif ins.wb:
            out.append(f'{self.W(m.base)}=t3+{total};')
        return out

    def emit(self):
        fn = self.fn
        lines = []
        order = sorted(fn.insns)
        bodies = []
        for idx, a in enumerate(order):
            self.ins = ins = fn.insns[a]
            try:
                b = self.body()
            except (Unsupported, KeyError, IndexError, AttributeError, StopIteration, TypeError) as e:
                self.unsupported.append((ins.mnem, str(e)))
                b = [f'TRAP({h(BASE + a)},"{ins.mnem} {ins.opstr}");']
            cond = self.cond()
            if cond and b:
                b = [f'if ({cond}) {{ ' + ' '.join(b) + ' }']
            if TRACE:
                b = [f'TRC({h(a)});'] + b
            term = self.terminates(ins)
            nxt = a + ins.size
            tail = []
            if not term:
                following = order[idx + 1] if idx + 1 < len(order) else None
                if following != nxt:
                    if nxt in fn.insns:
                        self.gotos.add(nxt)
                        tail = [f'goto L{nxt:x};']
                    elif self.p.entries.get(nxt) == fn.thumb:
                        self.used_funcs.add(nxt)
                        tail = [f'TAIL(F_{nxt:x});']
                    else:
                        tail = [f'TRAP({h(BASE + nxt)},"fell off");']
            bodies.append((a, b + tail))
        self.gotos.add(fn.entry)
        resumes = sorted(r for r in fn.resumes if r in fn.insns)
        self.gotos.update(resumes)
        out = [f'void F_{fn.entry:x}(Cpu *c) {{', 'DECL; SI;']
        if resumes:
            out.append('uint32_t esp = sp;')
        out.append(f'goto L{fn.entry:x};')
        for a, b in bodies:
            if a in self.gotos:
                out.append(f'L{a:x}:;')
            out.extend(b)
        for a in sorted(self.gotos - set(order)):
            out.append(f'L{a:x}:;')
            out.append(f'TRAP({h(BASE + a)},"no code decoded here");')
        out.append('unwind:;')
        if resumes:
            out.append('if (c->unw_sp < esp) switch (c->unw_pc & ~1u) {')
            for a in resumes:
                out.append(f'case {h(BASE + a)}: c->unw = 0; SI; goto L{a:x};')
            out.append('}')
        out.append('return;')
        out.append('}')
        return '\n'.join(out)

    def terminates(self, ins):
        if ins.cc not in (A.ARM_CC_AL, A.ARM_CC_INVALID):
            return False
        iid = ins.id
        if iid in (A.ARM_INS_B, A.ARM_INS_BX, A.ARM_INS_TBB, A.ARM_INS_TBH, A.ARM_INS_UDF, A.ARM_INS_BKPT):
            return True
        return is_pc_write(ins)
