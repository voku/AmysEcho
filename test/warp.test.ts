import assert from "node:assert/strict";
import { test } from "node:test";
import { Warp } from "../src/net/machine.ts";

/** The same as kernel.c, written for reading and not for speed. */
function slowly(a: Float32Array, b: Float32Array, { width, band = Infinity, loose = 0 }: { width: number; band?: number; loose?: number }): number {
  const [rows, cols] = [a.length / width, b.length / width];
  const apart = (i: number, j: number): number => Math.hypot(...Array.from({ length: width }, (_, k) => a[i * width + k]! - b[j * width + k]!));
  const ways: { cost: number; steps: number }[][] = [];
  let best = Infinity;
  for (let i = 0; i <= rows; i += 1) {
    ways.push([]);
    for (let j = 0; j <= cols; j += 1) {
      if (i === 0 || j === 0) { ways[i]!.push({ cost: i + j <= loose ? 0 : Infinity, steps: 0 }); continue; }
      const from = [ways[i - 1]![j - 1]!, ways[i - 1]![j]!, ways[i]![j - 1]!].reduce((least, one) => (one.cost < least.cost ? one : least));
      const here = Math.abs(i - j) > band ? { cost: Infinity, steps: 0 } : { cost: from.cost + apart(i - 1, j - 1), steps: from.steps + 1 };
      ways[i]!.push(here);
      if ((i === rows && j >= cols - loose) || (j === cols && i >= rows - loose)) best = Math.min(best, here.cost / here.steps);
    }
  }
  return best;
}

let seed = 7;
const random = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const path = (steps: number, width: number): Float32Array => {
  const at = Array.from({ length: width }, random);
  return Float32Array.from({ length: steps * width }, (_, i) => (at[i % width]! += random() - 0.5));
};

test("time warping gives what its definition says, whatever the lengths", () => {
  for (const how of [{ width: 26 }, { width: 5, band: 8, loose: 4 }, { width: 3, loose: 2 }, { width: 8, band: 3 }]) {
    const warp = new Warp(40, how);
    for (const [rows, cols] of [[24, 24], [40, 38], [9, 12], [13, 11]] as const) {
      const [a, b] = [path(rows, how.width), path(cols, how.width)];
      const [quick, slow] = [warp.distance(a, b), slowly(a, b, how)];
      assert.ok(Math.abs(quick - slow) < 1e-5, `${JSON.stringify(how)} ${rows} x ${cols}: ${quick} and ${slow}`);
      assert.ok(warp.distance(a, a) < 1e-6);
    }
    assert.throws(() => warp.distance(path(41, how.width), path(9, how.width)), RangeError);
    assert.throws(() => warp.distance(new Float32Array(0), path(9, how.width)), RangeError);
  }
});

test("said more slowly it is still the same", () => {
  const word = path(20, 4);
  const slowly = Float32Array.from({ length: 160 }, (_, i) => word[Math.floor(i / 8) * 4 + (i % 4)]!);
  assert.ok(new Warp(40, { width: 4 }).distance(word, slowly) < 1e-6);
});
