/*
 * The one heavy loop of all networks here: a convolution, four numbers at a
 * time (WebAssembly SIMD). scripts/build-kernel.ts turns it into kernel.ts.
 *
 * Input lies as x[time][band][channel]. Weights lie in panels of 8 outputs:
 * w[panel][kt * kf * n][8].
 */
#include <wasm_simd128.h>
#define PANEL 8

/* Four rows of inputs times one panel of weights. */
static inline void four(const float *const x[4], const float *w, const float *b, int n, float *const y[4]) {
  v128_t a0 = wasm_v128_load(b), a1 = wasm_v128_load(b + 4), b0 = a0, b1 = a1, c0 = a0, c1 = a1, d0 = a0, d1 = a1;
  for (int i = 0; i < n; i++, w += PANEL) {
    const v128_t w0 = wasm_v128_load(w), w1 = wasm_v128_load(w + 4);
    v128_t s = wasm_v128_load32_splat(x[0] + i);
    a0 = wasm_f32x4_add(a0, wasm_f32x4_mul(s, w0)); a1 = wasm_f32x4_add(a1, wasm_f32x4_mul(s, w1));
    s = wasm_v128_load32_splat(x[1] + i);
    b0 = wasm_f32x4_add(b0, wasm_f32x4_mul(s, w0)); b1 = wasm_f32x4_add(b1, wasm_f32x4_mul(s, w1));
    s = wasm_v128_load32_splat(x[2] + i);
    c0 = wasm_f32x4_add(c0, wasm_f32x4_mul(s, w0)); c1 = wasm_f32x4_add(c1, wasm_f32x4_mul(s, w1));
    s = wasm_v128_load32_splat(x[3] + i);
    d0 = wasm_f32x4_add(d0, wasm_f32x4_mul(s, w0)); d1 = wasm_f32x4_add(d1, wasm_f32x4_mul(s, w1));
  }
  wasm_v128_store(y[0], a0); wasm_v128_store(y[0] + 4, a1); wasm_v128_store(y[1], b0); wasm_v128_store(y[1] + 4, b1);
  wasm_v128_store(y[2], c0); wasm_v128_store(y[2] + 4, c1); wasm_v128_store(y[3], d0); wasm_v128_store(y[3] + 4, d1);
}

/*
 * x[t][f][n] to y[t - kt + 1][f][p]. The window is kt wide in time and kf in
 * the bands, with zeros below the lowest and above the highest band. "row"
 * is room for 4 * kt * kf * n numbers. Afterwards negative values are
 * multiplied with "slope" and cut off at "least" (slope 1: left as they are).
 */
__attribute__((export_name("conv")))
void conv(float *y, const float *x, const float *w, const float *b, float *row, int t, int f, int n, int p, int kt, int kf, float slope, float least) {
  const int rows = (t - kt + 1) * f, wide = kt * kf * n, padF = kf / 2;
  float spare[4][PANEL];
  for (int r = 0; r < rows; r += 4) {
    const float *in[4];
    float *out[4];
    for (int k = 0; k < 4; k++) {
      if (r + k >= rows) { in[k] = in[0]; continue; }
      const int at = (r + k) / f, place = (r + k) % f - padF;
      if (kt == 1 && kf == 1) { in[k] = x + (at * f + place) * n; continue; }
      float *to = row + k * wide;
      in[k] = to;
      for (int s = 0; s < kt; s++) for (int q = 0; q < kf; q++, to += n) {
        const int T = at + s, F = place + q;
        if (F < 0 || F >= f) for (int c = 0; c < n; c++) to[c] = 0.0f;
        else { const float *from = x + (T * f + F) * n; for (int c = 0; c < n; c++) to[c] = from[c]; }
      }
    }
    for (int q = 0; q < p; q += PANEL) {
      for (int k = 0; k < 4; k++) out[k] = r + k < rows ? y + (r + k) * p + q : spare[k];
      four(in, w + q * wide, b + q, wide, out);
    }
  }
  if (slope != 1.0f) {
    const v128_t zero = wasm_f32x4_splat(0.0f), s = wasm_f32x4_splat(slope), l = wasm_f32x4_splat(least);
    for (int i = 0; i < rows * p; i += 4) {
      const v128_t v = wasm_v128_load(y + i), below = wasm_f32x4_max(wasm_f32x4_mul(v, s), l);
      wasm_v128_store(y + i, wasm_v128_bitselect(below, v, wasm_f32x4_lt(v, zero)));
    }
  }
}
