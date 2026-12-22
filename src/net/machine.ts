/** Memory and arithmetic for the small networks of this app: one WebAssembly function and the room its numbers lie in. */
import { KERNEL } from "./kernel.ts";

interface Exports {
  readonly memory: WebAssembly.Memory;
  readonly __heap_base: WebAssembly.Global<"i32">;
  conv(y: number, x: number, w: number, b: number, row: number, t: number, f: number, n: number, p: number, kt: number, kf: number, slope: number, least: number): void;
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
