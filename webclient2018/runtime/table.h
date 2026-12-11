#ifndef RBX18_TABLE_H
#define RBX18_TABLE_H
#include "cpu.h"

typedef struct { uint32_t addr; GuestFn fn; } FnEntry;
typedef struct { const char *name; GuestFn fn; } ImportEntry;

extern const FnEntry rt_fn_table[];
extern const uint32_t rt_fn_count;
extern const ImportEntry rt_import_table[];
extern const uint32_t rt_import_count;

typedef struct { const char *name; uint32_t addr; } DataImport;
extern const DataImport rt_data_imports[];
extern const uint32_t rt_data_import_count;
extern const uint32_t rt_init_array[];
extern const uint32_t rt_init_count;
extern const uint32_t rt_image_span;
extern const uint32_t rt_image_file_end;
extern const uint32_t rt_image_data_end;
extern uint32_t rt_exidx_addr;
extern uint32_t rt_exidx_count;

#endif
