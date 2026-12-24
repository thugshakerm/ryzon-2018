#include "rt.h"

#define GL_FUNCS(X) \
    X(ANativeWindow_release) X(ANativeWindow_fromSurface) X(ANativeWindow_acquire) X(ANativeWindow_getHeight) X(ANativeWindow_getWidth) \
    X(eglGetDisplay) X(eglInitialize) X(eglMakeCurrent) X(eglQuerySurface) X(eglGetConfigAttrib) X(eglSwapInterval) \
    X(eglGetProcAddress) X(eglGetError) X(eglChooseConfig) X(eglCreateWindowSurface) X(eglDestroyContext) X(eglDestroySurface) \
    X(eglTerminate) X(eglGetCurrentContext) \
    X(glGetString) X(glGetError) X(glGetIntegerv) X(glDeleteBuffers) X(glGenBuffers) X(glBindBuffer) X(glBufferData) X(glBufferSubData) \
    X(glGenFramebuffers) X(glBindFramebuffer) X(glFramebufferRenderbuffer) X(glFramebufferTexture2D) X(glCheckFramebufferStatus) \
    X(glDeleteFramebuffers) X(glEnableVertexAttribArray) X(glVertexAttribPointer) X(glDrawElements) X(glDrawArrays) \
    X(glDisableVertexAttribArray) X(glDeleteShader) X(glCreateShader) X(glShaderSource) X(glCompileShader) X(glGetShaderiv) \
    X(glGetShaderInfoLog) X(glDeleteProgram) X(glCreateProgram) X(glAttachShader) X(glBindAttribLocation) X(glLinkProgram) \
    X(glGetProgramiv) X(glGetActiveUniform) X(glGetUniformLocation) X(glGetProgramInfoLog) X(glUseProgram) X(glUniform1i) \
    X(glUniform4fv) X(glGenRenderbuffers) X(glBindRenderbuffer) X(glRenderbufferStorage) X(glActiveTexture) X(glGenTextures) \
    X(glBindTexture) X(glCompressedTexImage2D) X(glTexImage2D) X(glTexParameteri) X(glDeleteTextures) X(glDeleteRenderbuffers) \
    X(glPixelStorei) X(glCompressedTexSubImage2D) X(glTexSubImage2D) X(glViewport) X(glColorMask) X(glDepthMask) X(glStencilMask) \
    X(glClearColor) X(glClearDepthf) X(glClearStencil) X(glClear) X(glCopyTexSubImage2D) X(glGenerateMipmap) X(glEnable) \
    X(glCullFace) X(glDisable) X(glPolygonOffset) X(glBlendFunc) X(glBlendFuncSeparate) X(glDepthFunc) X(glStencilFunc) X(glStencilOp)

#define GL_HOOKED(X) X(eglCreateContext) X(eglSwapBuffers)
#define GL_ALL(X) GL_FUNCS(X) GL_HOOKED(X)

WASM_IMPORT(js_gl) uint32_t js_gl(uint32_t id, uint32_t a0, uint32_t a1, uint32_t a2, uint32_t a3, uint32_t sp);
WASM_IMPORT(js_canvas) void js_canvas(void);
WASM_IMPORT(js_present) void js_present(void);

#define ENUM(name) GL_ID_##name,
enum { GL_ALL(ENUM) GL_COUNT };

#define NAME(name) #name,
static const char *const gl_names[] = { GL_ALL(NAME) };

#define FORWARD(name) js_gl(GL_ID_##name, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13])
#define DEFINE(name) void H_##name(Cpu *c) { c->r[0] = FORWARD(name); }
GL_FUNCS(DEFINE)

void H_eglCreateContext(Cpu *c) {
    js_canvas();
    c->r[0] = FORWARD(eglCreateContext);
}

void H_eglSwapBuffers(Cpu *c) {
    c->r[0] = FORWARD(eglSwapBuffers);
    js_present();
}

WASM_EXPORT(rt_gl_count) uint32_t rt_gl_count(void) { return GL_COUNT; }
WASM_EXPORT(rt_gl_name) uint32_t rt_gl_name(uint32_t id) { return id < GL_COUNT ? (uint32_t)(uintptr_t)gl_names[id] : 0; }
