import { SAMPLE_RATE } from "./mel.ts";

/** Brings a stream of samples from the microphone's rate to 16 kHz, with a short low-pass so that nothing folds back. */
export class Resampler {
  readonly #step: number;
  readonly #taps: number;
  readonly #cutoff: number;
  #kept: Float32Array = new Float32Array(0);
  #at = 0;

  constructor(rate: number) {
    if (!(rate >= 8000 && rate <= 192_000)) throw new RangeError(`unusable sample rate ${rate}`);
    this.#step = rate / SAMPLE_RATE;
    this.#cutoff = Math.min(1, 1 / this.#step) * 0.94;
    this.#taps = Math.ceil(12 * Math.max(1, this.#step));
  }

  push(piece: Float32Array): Float32Array {
    if (this.#step === 1) return piece;
    const all = new Float32Array(this.#kept.length + piece.length);
    all.set(this.#kept);
    all.set(piece, this.#kept.length);
    const out: number[] = [];
    let at = this.#at;
    for (; at + this.#taps < all.length; at += this.#step) {
      const centre = Math.floor(at);
      let sum = 0;
      let weights = 0;
      for (let i = Math.max(0, centre - this.#taps + 1); i <= centre + this.#taps; i += 1) {
        const x = i - at;
        const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / (this.#taps + 1));
        const angle = Math.PI * x * this.#cutoff;
        const weight = (Math.abs(angle) < 1e-6 ? 1 : Math.sin(angle) / angle) * window;
        sum += all[i]! * weight;
        weights += weight;
      }
      out.push(sum / weights);
    }
    const drop = Math.max(0, Math.floor(at) - this.#taps);
    this.#kept = all.slice(drop);
    this.#at = at - drop;
    return Float32Array.from(out);
  }
}
