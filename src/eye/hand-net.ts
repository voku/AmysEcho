/**
 * What shape a hand has: the first half of Google's gesture recogniser
 * (MediaPipe), which knows a handful of gestures by name. The names are cut
 * off; what is left turns 21 points into 128 numbers in which similar hand
 * shapes lie close together, whatever their place, size and small tilt.
 */
import { halves, Machine, type Weights } from "../net/machine.ts";
import { HAND_POINTS, type Point } from "./trace.ts";

export const HAND_SHAPE = 128;
const PALM = [0, 1, 5, 9, 13, 17];
const BLOCKS = 5;

export class HandNet {
  readonly #machine = new Machine(HAND_SHAPE);
  readonly #layers: Weights[] = [];
  readonly #norms: { readonly scale: Float32Array; readonly shift: Float32Array }[] = [];
  readonly #in = this.#machine.reserve(HAND_SHAPE);
  readonly #out = this.#machine.reserve(HAND_SHAPE);

  constructor(file: ArrayBuffer) {
    const values = halves(file);
    let at = 0;
    const take = (count: number): Float32Array => values.subarray(at, (at += count));
    // Two ways in, the second half of the second way, the blocks, the way out.
    for (let k = 0; k < 4 + BLOCKS; k += 1) {
      const input = k < 2 ? HAND_POINTS * 2 : HAND_SHAPE;
      const bend = k === 1 || k === 3 + BLOCKS ? { slope: 0 } : {};
      this.#layers.push(this.#machine.layer({ input, output: HAND_SHAPE, kt: 1, kf: 1, ...bend }, take(input * HAND_SHAPE), take(HAND_SHAPE)));
    }
    for (let k = 0; k <= BLOCKS; k += 1) this.#norms.push({ scale: take(HAND_SHAPE), shift: take(HAND_SHAPE) });
    if (at !== values.length) throw new Error("the file of the hand network does not fit");
  }

  #run(layer: number, values: Float32Array): Float32Array {
    this.#machine.at(this.#in, values.length).set(values);
    this.#machine.run(this.#out, this.#in, 1, 1, this.#layers[layer]!);
    return this.#machine.at(this.#out, HAND_SHAPE).slice();
  }

  /** The shape of a right hand; left hands are to be mirrored first. */
  shape(points: readonly Point[]): Float32Array {
    let x = 0;
    let y = 0;
    for (const i of PALM) { x += points[i]![0] / PALM.length; y += points[i]![1] / PALM.length; }
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 1e-5;
    const flat = Float32Array.from({ length: HAND_POINTS * 2 }, (_, i) => (i % 2 === 0 ? points[i >> 1]![0] - x : points[i >> 1]![1] - y) / size);
    const add = (a: Float32Array, b: Float32Array): Float32Array => a.map((value, i) => value + b[i]!);
    const norm = (values: Float32Array, k: number): Float32Array => values.map((value, i) => Math.max(0, value * this.#norms[k]!.scale[i]! + this.#norms[k]!.shift[i]!));
    let now = add(this.#run(0, flat), this.#run(2, this.#run(1, flat)));
    for (let k = 0; k < BLOCKS; k += 1) now = add(now, this.#run(3 + k, norm(now, k)));
    return this.#run(3 + BLOCKS, norm(now, BLOCKS));
  }
}
