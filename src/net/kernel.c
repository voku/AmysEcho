/*
 * The two heavy loops of this app, four numbers at a time (WebAssembly SIMD):
 * the convolution of all networks here, and time warping. scripts/build-kernel.ts
 * turns them into kernel.ts.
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

/* How far two rows of n numbers are apart. */
static inline double apart(const float *a, const float *b, int n) {
  v128_t sum = wasm_f32x4_splat(0.0f);
  int i = 0;
  for (; i + 4 <= n; i += 4) {
    const v128_t d = wasm_f32x4_sub(wasm_v128_load(a + i), wasm_v128_load(b + i));
    sum = wasm_f32x4_add(sum, wasm_f32x4_mul(d, d));
  }
  float all = wasm_f32x4_extract_lane(sum, 0) + wasm_f32x4_extract_lane(sum, 1) + wasm_f32x4_extract_lane(sum, 2) + wasm_f32x4_extract_lane(sum, 3);
  for (; i < n; i++) all += (a[i] - b[i]) * (a[i] - b[i]);
  return __builtin_sqrt((double)all);
}

/*
 * Time warping: the mean cost along the cheapest way through a[rows][n] and
 * b[cols][n]. The way may run ahead or fall behind by "band" steps. Up to
 * "loose" steps at the beginning and at the end of either one do not count.
 * "room" is room for 4 * (cols + 1) doubles.
 */
__attribute__((export_name("warp")))
double warp(const float *a, const float *b, int rows, int cols, int n, int band, int loose, double *room) {
  /* No infinity: the compiler is told that there is none. */
  const double never = 1e30;
  double *cost = room, *steps = room + cols + 1, *lastCost = steps + cols + 1, *lastSteps = lastCost + cols + 1, best = never;
  for (int j = 0; j <= cols; j++) { lastCost[j] = j <= loose ? 0.0 : never; lastSteps[j] = 0.0; }
  for (int i = 1; i <= rows; i++) {
    for (int j = 0; j <= cols; j++) { cost[j] = never; steps[j] = 0.0; }
    if (i <= loose) cost[0] = 0.0;
    const int from = i - band > 1 ? i - band : 1, to = i + band < cols ? i + band : cols;
    for (int j = from; j <= to; j++) {
      const double both = lastCost[j - 1], up = lastCost[j], left = cost[j - 1], here = apart(a + (i - 1) * n, b + (j - 1) * n, n);
      if (both <= up && both <= left) { cost[j] = both + here; steps[j] = lastSteps[j - 1] + 1.0; }
      else if (up <= left) { cost[j] = up + here; steps[j] = lastSteps[j] + 1.0; }
      else { cost[j] = left + here; steps[j] = steps[j - 1] + 1.0; }
      if (((i == rows && j >= cols - loose) || (j == cols && i >= rows - loose)) && cost[j] / steps[j] < best) best = cost[j] / steps[j];
    }
    double *const c = cost, *const s = steps;
    cost = lastCost; steps = lastSteps; lastCost = c; lastSteps = s;
  }
  return best;
}
