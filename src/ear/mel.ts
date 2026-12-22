/**
 * Sound to picture: 16 kHz samples become a log-mel spectrogram, 32 bands per
 * 10 ms, exactly as Google's speech embedding was trained on it (25 ms Hann
 * window every 10 ms, 60 to 3800 Hz, natural logarithm of the magnitude), so
 * that the network in `net.ts` can read it. One unit is about 8.7 dB.
 */
export const SAMPLE_RATE = 16_000;
export const HOP = 160;
export const WINDOW = 400;
export const BANDS = 32;
/** Milliseconds per mel frame. */
export const FRAME_MS = (HOP / SAMPLE_RATE) * 1000;

const SIZE = 512;
const BINS = SIZE / 2 + 1;
const LOWEST_HZ = 60;
const HIGHEST_HZ = 3800;

const hann = Float32Array.from({ length: WINDOW }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / WINDOW));

const hzToMel = (hz: number): number => 1127 * Math.log(1 + hz / 700);

interface Band { readonly from: number; readonly weights: Float32Array }

/** Triangular filters, evenly spaced on the mel scale. */
const filters: readonly Band[] = (() => {
  const low = hzToMel(LOWEST_HZ);
  const step = (hzToMel(HIGHEST_HZ) - low) / (BANDS + 1);
  return Array.from({ length: BANDS }, (_, band) => {
    const weights: number[] = [];
    let from = 0;
    for (let bin = 1; bin < BINS; bin += 1) {
      const at = (hzToMel((bin * SAMPLE_RATE) / SIZE) - low) / step - band;
      const weight = at <= 1 ? at : 2 - at;
      if (weight <= 0) continue;
      if (weights.length === 0) from = bin;
      weights.push(weight);
    }
    return { from, weights: Float32Array.from(weights) };
  });
})();

/** In-place radix-2 FFT of `SIZE` complex values. */
const reversed = Uint16Array.from({ length: SIZE }, (_, i) => {
  let r = 0;
  for (let bit = 1, x = i; bit < SIZE; bit <<= 1, x >>= 1) r = (r << 1) | (x & 1);
  return r;
});
const cosTable = Float32Array.from({ length: SIZE / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / SIZE));
const sinTable = Float32Array.from({ length: SIZE / 2 }, (_, k) => Math.sin((2 * Math.PI * k) / SIZE));

function fft(re: Float32Array, im: Float32Array): void {
  for (let size = 2; size <= SIZE; size <<= 1) {
    const half = size >> 1;
    const stride = SIZE / size;
    for (let start = 0; start < SIZE; start += size) {
      for (let k = 0; k < half; k += 1) {
        const c = cosTable[k * stride]!;
        const s = -sinTable[k * stride]!;
        const a = start + k;
        const b = a + half;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

const re = new Float32Array(SIZE);
const im = new Float32Array(SIZE);
const magnitude = new Float32Array(BINS);

/** How many whole frames `samples` samples give. */
export function frameCount(samples: number): number {
  return samples < WINDOW ? 0 : 1 + Math.floor((samples - WINDOW) / HOP);
}

/** The mel frames of `samples` (-1 to 1), row by row. */
export function melFrames(samples: Float32Array): Float32Array {
  const frames = frameCount(samples.length);
  const out = new Float32Array(frames * BANDS);
  for (let t = 0; t < frames; t += 1) {
    for (let n = 0; n < SIZE; n += 1) re[reversed[n]!] = n < WINDOW ? samples[t * HOP + n]! * hann[n]! : 0;
    im.fill(0);
    fft(re, im);
    for (let bin = 0; bin < BINS; bin += 1) magnitude[bin] = Math.sqrt(re[bin]! * re[bin]! + im[bin]! * im[bin]!);
    for (let band = 0; band < BANDS; band += 1) {
      const { from, weights } = filters[band]!;
      let sum = 0;
      for (let i = 0; i < weights.length; i += 1) sum += magnitude[from + i]! * weights[i]!;
      out[t * BANDS + band] = Math.log(sum + 0.001);
    }
  }
  return out;
}
