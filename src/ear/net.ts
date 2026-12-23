/**
 * The pretrained ear: Google's speech embedding (Lin et al. 2020,
 * arXiv:2002.01322, Apache-2.0), a small convolutional network trained on
 * millions of spoken clips to hear what makes two sounds the same word. It
 * knows no words and no language; it turns 0.8 s of sound into 96 numbers.
 *
 * Every layer slides over time without padding, so a whole utterance goes
 * through in one pass and gives one row of 96 numbers per 80 ms.
 */
import { halves, Machine, type Weights } from "../net/machine.ts";
import { BANDS } from "./mel.ts";

export const EMBEDDING = 96;
/** Mel frames one output row looks at, and frames between two rows. */
export const REACH = 76;
export const STRIDE = 8;

type Pool = readonly [times: number, bands: number];
/** [inputs, outputs, frames, bands] of each convolution. */
type Conv = readonly [input: number, output: number, kt: number, kf: number];
const LAYERS: readonly (Conv | Pool)[] = [
  [1, 24, 3, 3], [24, 24, 1, 3], [24, 24, 3, 1], [2, 2],
  [24, 48, 1, 3], [48, 48, 3, 1], [48, 48, 1, 3], [48, 48, 3, 1], [1, 2],
  [48, 72, 1, 3], [72, 72, 3, 1], [72, 72, 1, 3], [72, 72, 3, 1], [2, 2],
  [72, 96, 1, 3], [96, 96, 3, 1], [96, 96, 1, 3], [96, 96, 3, 1], [1, 2],
  [96, 96, 1, 3], [96, 96, 3, 1], [96, 96, 1, 3], [96, 96, 3, 1], [2, 2],
  [96, 96, 3, 1],
];
/** What the network does with negative values: a fifth of them, but not below -0.4. */
const BEND = { slope: 0.2, least: -0.4 };
/** Longest utterance in one pass, in mel frames. */
export const LONGEST = 1000;

export class Ear {
  readonly #machine = new Machine(9 * EMBEDDING);
  readonly #steps: (Weights | Pool)[] = [];
  /** The first layer has a normalisation of its own, between two bends. */
  readonly #scale: Float32Array;
  readonly #shift: Float32Array;
  readonly #room: readonly [number, number];

  constructor(file: ArrayBuffer) {
    const values = halves(file);
    let at = 0;
    const take = (count: number): Float32Array => {
      if (at + count > values.length) throw new Error("the file of the ear is not complete");
      return values.subarray(at, (at += count));
    };
    let scale = new Float32Array(0);
    let shift = scale;
    LAYERS.forEach((layer, index) => {
      if (layer.length === 2) { this.#steps.push(layer); return; }
      const [input, output, kt, kf] = layer;
      const weights = take(input * output * kt * kf);
      const bend = index === 0 ? { slope: 0, least: 0 } : index === LAYERS.length - 1 ? {} : BEND;
      this.#steps.push(this.#machine.layer({ input, output, kt, kf, ...bend }, weights, take(output)));
      if (index === 0) { scale = take(output).slice(); shift = take(output).slice(); }
    });
    if (at !== values.length) throw new Error("the file of the ear does not fit");
    this.#scale = scale;
    this.#shift = shift;
    this.#room = [this.#machine.reserve(LONGEST * BANDS * 24), this.#machine.reserve(LONGEST * BANDS * 24)];
  }

  /** One row of `EMBEDDING` numbers per `STRIDE` frames, for at least `REACH` mel frames. */
  embed(mel: Float32Array): Float32Array {
    let times = mel.length / BANDS;
    if (!Number.isInteger(times) || times < REACH || times > LONGEST) throw new RangeError(`cannot listen to ${times} mel frames`);
    const machine = this.#machine;
    let [from, to] = this.#room;
    let bands = BANDS;
    let channels = 1;
    machine.at(from, mel.length).set(mel);
    this.#steps.forEach((step, index) => {
      if ("w" in step) {
        times = machine.run(to, from, times, bands, step);
        channels = step.output;
        if (index === 0) {
          const values = machine.at(to, times * bands * channels);
          for (let i = 0; i < values.length; i += 1) {
            const value = values[i]! * this.#scale[i % channels]! + this.#shift[i % channels]!;
            values[i] = value < 0 ? Math.max(value * BEND.slope, BEND.least) : value;
          }
        }
      } else {
        const left = Math.floor(times / step[0]);
        const fewer = Math.floor(bands / step[1]);
        const values = machine.at(from, times * bands * channels);
        const most = machine.at(to, left * fewer * channels).fill(Number.NEGATIVE_INFINITY);
        for (let t = 0; t < left * step[0]; t += 1) {
          for (let f = 0; f < fewer * step[1]; f += 1) {
            const source = (t * bands + f) * channels;
            const target = (Math.floor(t / step[0]) * fewer + Math.floor(f / step[1])) * channels;
            for (let c = 0; c < channels; c += 1) if (values[source + c]! > most[target + c]!) most[target + c] = values[source + c]!;
          }
        }
        times = left;
        bands = fewer;
      }
      [from, to] = [to, from];
    });
    return machine.at(from, times * EMBEDDING).slice();
  }
}
