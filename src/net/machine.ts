/** Memory and arithmetic for the small networks of this app and for time warping: two WebAssembly functions and the room their numbers lie in. */
import { KERNEL } from "./kernel.ts";

interface Exports {
  readonly memory: WebAssembly.Memory;
  readonly __heap_base: WebAssembly.Global<"i32">;
  conv(y: number, x: number, w: number, b: number, row: number, t: number, f: number, n: number, p: number, kt: number, kf: number, slope: number, least: number): void;
  warp(a: number, b: number, rows: number, cols: number, n: number, band: number, loose: number, room: number): number;
}

/** What one convolution looks like; see kernel.c. */
export interface Shape { readonly input: number; readonly output: number; readonly kt: number; readonly kf: number; readonly slope?: number; readonly least?: number }
export interface Weights extends Shape { readonly w: number; readonly b: number }

export class Machine {
  readonly #do: Exports;
  #next: number;
  readonly #row: number;

  constructor(widest: number) {
    const bytes = Uint8Array.from(atob(KERNEL), (letter) => letter.charCodeAt(0));
    this.#do = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Exports;
    this.#next = Math.ceil(this.#do.__heap_base.value / 16) * 16;
    this.#row = this.reserve(4 * widest);
  }

  get functions(): Exports { return this.#do; }

  /** Room for `count` numbers; returns its place. */
  reserve(count: number): number {
    const place = this.#next;
    this.#next = Math.ceil((place + count * 4) / 16) * 16;
    const missing = this.#next - this.#do.memory.buffer.byteLength;
    if (missing > 0) this.#do.memory.grow(Math.ceil(missing / 65536));
    return place;
  }

  /** The numbers at a place. Not to be kept: more room moves the memory. */
  at(place: number, count: number): Float32Array { return new Float32Array(this.#do.memory.buffer, place, count); }

  put(values: Float32Array): number {
    const place = this.reserve(values.length);
    this.at(place, values.length).set(values);
    return place;
  }

  /** Stores a layer; `weights` in panels of 8 outputs. */
  layer(shape: Shape, weights: Float32Array, bias: Float32Array): Weights {
    if (weights.length !== shape.input * shape.output * shape.kt * shape.kf || shape.output % 8 !== 0) throw new Error("a layer has the wrong size");
    return { ...shape, w: this.put(weights), b: this.put(bias) };
  }

  /** Runs a layer on `t` times `f` bands at `x`, writes to `y`, returns how many times are left. */
  run(y: number, x: number, t: number, f: number, layer: Weights): number {
    const { input, output, kt, kf, slope = 1, least = 0, w, b } = layer;
    this.#do.conv(y, x, w, b, this.#row, t, f, input, output, kt, kf, slope, least);
    return t - kt + 1;
  }
}

/** How time warping compares two paths; see kernel.c. */
export interface Warping { /** Numbers per step. */ readonly width: number; readonly band?: number; readonly loose?: number }

/** Compares paths of up to `longest` steps, whatever their lengths. */
export class Warp {
  readonly #machine = new Machine(0);
  readonly #do = this.#machine.functions;
  readonly #width: number;
  readonly #band: number;
  readonly #loose: number;
  readonly #longest: number;
  readonly #a: number;
  readonly #b: number;
  readonly #room: number;

  constructor(longest: number, { width, band = longest, loose = 0 }: Warping) {
    [this.#longest, this.#width, this.#band, this.#loose] = [longest, width, band, loose];
    [this.#a, this.#b, this.#room] = [this.#machine.reserve(longest * width), this.#machine.reserve(longest * width), this.#machine.reserve(8 * (longest + 1))];
  }

  /** The mean cost of a step along the cheapest way through both. */
  distance(a: Float32Array, b: Float32Array): number {
    const [rows, cols] = [a.length / this.#width, b.length / this.#width];
    if (![rows, cols].every((steps) => Number.isInteger(steps) && steps > 0 && steps <= this.#longest)) throw new RangeError(`cannot compare ${rows} with ${cols} steps`);
    this.#machine.at(this.#a, a.length).set(a);
    this.#machine.at(this.#b, b.length).set(b);
    return this.#do.warp(this.#a, this.#b, rows, cols, this.#width, this.#band, this.#loose, this.#room);
  }
}

/** Reads 16-bit floating point numbers, half the size of ordinary ones. */
export function halves(file: ArrayBuffer): Float32Array {
  const whole = new Uint16Array(file);
  return Float32Array.from(whole, (bits) => {
    const sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >> 10) & 31;
    const fraction = bits & 1023;
    return sign * (exponent === 0 ? fraction * 2 ** -24 : (1 + fraction / 1024) * 2 ** (exponent - 15));
  });
}
