import json
import os
import sys
import time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.setrecursionlimit(10000)

from elfimage import BASE, IMPORT_BASE, IMPORT_STRIDE
import recomp
import emit

SHARD_BYTES = 1 << 20


def log(msg):
    print(msg, flush=True)


def write_if_changed(path, text):
    if os.path.exists(path):
        with open(path) as f:
            if f.read() == text:
                return
    with open(path, 'w') as f:
        f.write(text)


class Pending:
    def __init__(self, path):
        self.path = path
        self.parts = []

    def write(self, text):
        self.parts.append(text)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        if exc[0] is None:
            write_if_changed(self.path, ''.join(self.parts))


def main():
    lib, out = sys.argv[1], sys.argv[2]
    only = set(int(x, 16) for x in sys.argv[3].split(',')) if len(sys.argv) > 3 and sys.argv[3] else None
    gen = os.path.join(out, 'gen')
    os.makedirs(gen, exist_ok=True)
    prog = recomp.Program(lib)
    names = {}
    unsupported = Counter()
    shard = []
    shard_size = 0
    shard_no = 0
    imports_used = set()

    def flush():
        nonlocal shard, shard_size, shard_no
        if not shard:
            return
        write_if_changed(os.path.join(gen, f'f{shard_no:04d}.c'),
                         '#include "../../runtime/cpu.h"\n#include "funcs.h"\n' + '\n'.join(shard) + '\n')
        shard_no += 1
        shard = []
        shard_size = 0

    t = time.time()
    referenced = set()

    def sink(fn):
        nonlocal shard_size
        if only and fn.entry not in only:
            return
        fe = emit.FnEmitter(prog, fn, names)
        src = fe.emit()
        for m, why in fe.unsupported:
            unsupported[why if why.startswith(('vfp', 'vmov', 'vcvt')) else m.split('.')[0]] += 1
        imports_used.update(fe.used_imports)
        referenced.update(fe.used_funcs)
        shard.append(src)
        shard_size += len(src)
        if shard_size > SHARD_BYTES:
            flush()

    prog.discover(log=lambda m: log(f'  {m} ({time.time() - t:.0f}s)'), sink=sink)
    flush()
    missing = sorted(a for a in referenced if a not in prog.functions)
    if missing:
        stubs = [f'void F_{a:x}(Cpu *c) {{ rt_trap(c, 0x{BASE + a:x}u, "missing function"); }}' for a in missing]
        shard = stubs
        flush()
    entries = sorted(set(prog.functions) | set(missing))
    with open(os.path.join(out, 'modes.txt'), 'w') as f:
        for e in sorted(prog.functions):
            f.write(f'{e:x} {1 if prog.functions[e].thumb else 0}\n')
    log(f'{len(prog.functions)} functions, {len(missing)} stubs')
    im = prog.im
    with Pending(os.path.join(gen, 'funcs.h')) as f:
        f.write('#ifndef RBX18_FUNCS_H\n#define RBX18_FUNCS_H\n#include "../../runtime/cpu.h"\n#include "../../runtime/neon.h"\n')
        f.write('void rt_setjmp(Cpu *c, uint32_t ret);\n')
        for e in entries:
            if only and e not in only:
                continue
            f.write(f'void F_{e:x}(Cpu *c);\n')
        for name in im.imports:
            f.write(f'void H_{name}(Cpu *c);\n')
        f.write('#endif\n')
    with Pending(os.path.join(gen, 'table.c')) as f:
        f.write('#include "funcs.h"\n#include "../../runtime/table.h"\n')
        f.write('const FnEntry rt_fn_table[] = {\n')
        n = 0
        for e in entries:
            if only and e not in only:
                continue
            f.write(f'{{0x{BASE + e:x}u,F_{e:x}}},\n')
            n += 1
        f.write('};\n')
        f.write(f'const uint32_t rt_fn_count = {n};\n')
        f.write('const ImportEntry rt_import_table[] = {\n')
        for i, name in enumerate(im.imports):
            f.write(f'{{"{name}",H_{name}}},\n')
        f.write('};\n')
        f.write(f'const uint32_t rt_import_count = {len(im.imports)};\n')
        f.write('const DataImport rt_data_imports[] = {\n')
        for name, addr in sorted(im.data_imports.items()):
            f.write(f'{{"{name}",0x{addr:x}u}},\n')
        f.write('};\n')
        f.write(f'const uint32_t rt_data_import_count = {len(im.data_imports)};\n')
        inits = [BASE + a for a in im.init_list if a not in (0, (1 << 32) - BASE - 1)]
        f.write('const uint32_t rt_init_array[] = {' + ','.join(f'0x{a:x}u' for a in inits) + '};\n')
        f.write(f'const uint32_t rt_init_count = {len(inits)};\n')
        f.write(f'const uint32_t rt_image_span = 0x{BASE + im.span:x}u;\n')
        f.write(f'const uint32_t rt_image_file_end = 0x{BASE + im.file_span:x}u;\n')
        f.write(f'const uint32_t rt_image_data_end = 0x{im.data_end:x}u;\n')
        f.write(f'uint32_t rt_exidx_addr = 0x{BASE + im.exidx_range[0]:x}u;\n')
        f.write(f'uint32_t rt_exidx_count = {im.exidx_range[1] // 8};\n')
    with Pending(os.path.join(gen, 'stubs.c')) as f:
        f.write('#include "../../runtime/rt.h"\n')
        for name in im.imports:
            f.write(f'__attribute__((weak)) void H_{name}(Cpu *c) {{ rt_unimpl(c, "{name}"); }}\n')
    with open(os.path.join(out, 'image.bin'), 'wb') as f:
        f.write(im.image_bytes())
    layout = {
        'base': BASE,
        'importBase': IMPORT_BASE,
        'importStride': IMPORT_STRIDE,
        'fileSpan': im.file_span,
        'span': im.span,
        'dataImports': im.data_imports,
        'dataEnd': im.data_end,
        'initArray': [BASE + a for a in im.init_list if a not in (0, (1 << 32) - BASE - 1)],
        'exports': {k: BASE + v for k, v in im.exports.items() if k.startswith(('Java_', 'JNI_'))},
        'exidx': [BASE + im.exidx_range[0], im.exidx_range[1]],
        'imports': im.imports,
    }
    with open(os.path.join(out, 'layout.json'), 'w') as f:
        json.dump(layout, f, indent=1)
    with open(os.path.join(out, 'unsupported.json'), 'w') as f:
        json.dump(unsupported.most_common(), f, indent=1)
    for name in os.listdir(gen):
        if name.startswith('f') and name.endswith('.c') and int(name[1:5]) >= shard_no:
            os.remove(os.path.join(gen, name))
    log(f'shards {shard_no}, unsupported {sum(unsupported.values())}')
    for k, v in unsupported.most_common(60):
        log(f'  {v:7d} {k}')


if __name__ == '__main__':
    main()
