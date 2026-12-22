/**
 * From one sign to a "sign print", and how far two of them are apart.
 *
 * A print is the path of both hands: where they are from moment to moment,
 * seen from the shoulders, how fast they move and which shape they have.
 * It needs no knowledge of any sign language, only the same movement again;
 * that fits signs a child has made her own.
 */
import type { SignTrace } from "../data/types.ts";
import { HAND_SHAPE, type HandNet } from "./hand-net.ts";
import { fromTrace, type Look, type Point } from "./trace.ts";

const STEPS = 24;
/** Per hand and step: place, speed, shape. */
const PER_HAND = 4 + HAND_SHAPE;
const PER_STEP = 2 * PER_HAND;
/** Where a hand is counts most: children learn the place of a sign first and its hand shape last. */
const PLACE_COUNTS = 1.5;
const SPEED_COUNTS = 0.25;
/** The time warping may run ahead or fall behind by this many steps. */
const BAND = 8;
/** Steps at either end that do not count. */
const LOOSE = 4;
/** A hand seen in fewer looks than this share did not take part. */
const TAKES_PART = 0.2;
/** The other hand is a little less likely than the usual one. */
const OTHER_HAND = 0.15;
/** So is leaving a hand out that only lay there: it may belong to the sign. */
const IDLE_HAND = 0.1;
/** Where a hand is that takes no part: hanging down. In shoulder widths. */
const HANGING: Point = [0, 1.6];

/**
 * One way to look at a movement, and what it costs to choose it. An attempt
 * is also looked at as if she had used the other hand. A hand that only lay
 * there is once counted and once not: today it is in the picture, tomorrow
 * it is not. Each path has `STEPS * PER_STEP` numbers.
 */
interface Way { readonly path: Float32Array; readonly costs: number }
export interface SignPrint { readonly ways: readonly Way[] }

interface Timed { readonly at: number; readonly value: readonly Point[] }

/** The points at any time, straight lines between the looks they were seen in. */
function follow(seen: readonly Timed[]): (at: number) => readonly Point[] {
  let i = 0;
  return (at) => {
    if (i > 0 && seen[i]!.at > at) i = 0;
    while (i < seen.length - 2 && seen[i + 1]!.at <= at) i += 1;
    const [a, b] = [seen[i]!, seen[Math.min(i + 1, seen.length - 1)]!];
    const share = b.at === a.at ? 0 : Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)));
    return a.value.map((point, k) => [point[0] + (b.value[k]![0] - point[0]) * share, point[1] + (b.value[k]![1] - point[1]) * share] as const);
  };
}

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!;
const handSize = (hand: readonly Point[]): number => Math.hypot(hand[9]![0] - hand[0]![0], hand[9]![1] - hand[0]![1]);

/** Places in `Look.body`. */
const NOSE = 0;
const [LEFT_SHOULDER, RIGHT_SHOULDER] = [5, 6];
/** An outstretched palm is about this many times narrower than the shoulders are wide. */
const PALMS_PER_SHOULDERS = 4.7;

/** One attempt with everything measured from the middle between the shoulders, in shoulder widths. */
interface Scene { readonly from: number; readonly to: number; readonly left: readonly Timed[] | null; readonly right: readonly Timed[] | null }

function sceneOf(looks: readonly Look[]): Scene {
  const hands = looks.flatMap((look) => [look.left, look.right]).filter((hand) => hand !== null);
  const pairs = looks.flatMap((look) => { const [a, b] = [look.body?.[LEFT_SHOULDER], look.body?.[RIGHT_SHOULDER]]; return a && b ? [[a, b] as const] : []; });
  let [x, y, width] = [0, 0, 0];
  if (pairs.length > 0) {
    x = middle(pairs.map(([a, b]) => (a[0] + b[0]) / 2));
    y = middle(pairs.map(([a, b]) => (a[1] + b[1]) / 2));
    width = middle(pairs.map(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1])));
  }
  if (width < 0.02) {
    // The shoulders are out of the picture: go by the head, or by the hands alone.
    width = Math.max(0.02, hands.length === 0 ? 0 : PALMS_PER_SHOULDERS * middle(hands.map(handSize)));
    const noses = looks.flatMap((look) => (look.body?.[NOSE] ? [look.body[NOSE]] : []));
    const from = noses.length > 0 ? noses : hands.map((hand) => hand[0]!);
    if (from.length > 0) { x = middle(from.map((point) => point[0])); y = middle(from.map((point) => point[1])) + (noses.length > 0 ? 0.8 : -0.9) * width; }
  }
  const place = (point: Point): Point => [(point[0] - x) / width, (point[1] - y) / width];
  const hand = (side: "left" | "right"): readonly Timed[] | null => {
    const seen = looks.flatMap((look) => (look[side] === null ? [] : [{ at: look.at, value: look[side].map(place) }]));
    return seen.length < Math.max(2, TAKES_PART * looks.length) ? null : seen;
  };
  return { from: looks[0]?.at ?? 0, to: looks.at(-1)?.at ?? 0, left: hand("left"), right: hand("right") };
}

function pathOf(scene: Scene, net: HandNet): Float32Array {
  const path = new Float32Array(STEPS * PER_STEP);
  ([scene.right, scene.left] as const).forEach((seen, h) => {
    const flip = h === 0 ? 1 : -1;
    const places: Point[] = [];
    const points = seen === null ? null : follow(seen);
    for (let t = 0; t < STEPS; t += 1) {
      if (points === null) { places.push(HANGING); continue; }
      const hand = points(scene.from + ((scene.to - scene.from) * t) / (STEPS - 1));
      places.push(hand[0]!);
      // Left hands are mirrored, so that one shape is one shape on both sides.
      const shape = net.shape(hand.map(([x, y]) => [x * flip, y] as const));
      const length = Math.hypot(...shape) || 1;
      for (let i = 0; i < HAND_SHAPE; i += 1) path[t * PER_STEP + h * PER_HAND + 4 + i] = shape[i]! / length;
    }
    for (let t = 0; t < STEPS; t += 1) {
      const at = t * PER_STEP + h * PER_HAND;
      const [before, after] = [Math.max(0, t - 1), Math.min(STEPS - 1, t + 1)];
      const speed = (SPEED_COUNTS * STEPS) / 4 / (after - before);
      for (const axis of [0, 1] as const) {
        path[at + axis] = places[t]![axis] * PLACE_COUNTS;
        path[at + 2 + axis] = (places[after]![axis] - places[before]![axis]) * speed;
      }
    }
  });
  return path;
}

/** The same movement in a mirror. */
function mirrored(path: Float32Array): Float32Array {
  const out = new Float32Array(path.length);
  for (let from = 0; from < path.length; from += PER_HAND) {
    const to = from + ((from / PER_HAND) % 2 === 0 ? PER_HAND : -PER_HAND);
    out.set(path.subarray(from, from + PER_HAND), to);
    // Place and speed to the side turn around; shapes are already told as if both were right hands.
    out[to] = -out[to]!;
    out[to + 2] = -out[to + 2]!;
  }
  return out;
}

/** A hand lies still when it stays this close to one place, while the other one goes further than the second value. */
const LIES = 0.15;
const GOES = 0.25;
/** How far the wrist gets from its usual place, the wildest tenth left out. */
function reach(seen: readonly Timed[]): number {
  const [x, y] = [0, 1].map((axis) => middle(seen.map((one) => one.value[0]![axis as 0 | 1]))) as [number, number];
  return seen.map((one) => Math.hypot(one.value[0]![0] - x, one.value[0]![1] - y)).sort((a, b) => a - b)[Math.floor(seen.length * 0.9)]!;
}
function withoutIdle(scene: Scene): Scene | null {
  if (scene.left === null || scene.right === null) return null;
  const [left, right] = [reach(scene.left), reach(scene.right)];
  if (left < LIES && right > GOES) return { ...scene, left: null };
  return right < LIES && left > GOES ? { ...scene, right: null } : null;
}

/** What a taught example looks like. */
export function shownPrint(trace: SignTrace, net: HandNet): SignPrint {
  const scene = sceneOf(fromTrace(trace));
  const less = withoutIdle(scene);
  return { ways: [{ path: pathOf(scene, net), costs: 0 }, ...(less === null ? [] : [{ path: pathOf(less, net), costs: IDLE_HAND }])] };
}

/** An example, looked at as if it were a new attempt. */
export function asAttempt({ ways }: SignPrint): SignPrint {
  return { ways: [...ways, ...ways.map(({ path, costs }) => ({ path: mirrored(path), costs: costs + OTHER_HAND }))] };
}

/** What an attempt looks like. */
export function signPrint(trace: SignTrace, net: HandNet): SignPrint { return asAttempt(shownPrint(trace, net)); }

/**
 * Time warping on two paths of equal length. Up to `LOOSE` steps at the
 * beginning and at the end of either one do not count: on its way there and
 * back a hand comes from wherever it rested, today the lap, tomorrow the
 * table, and that says nothing about the sign.
 */
function pathDistance(a: Float32Array, b: Float32Array): number {
  let best = Number.POSITIVE_INFINITY;
  let previous = Float64Array.from({ length: STEPS + 1 }, (_, j) => (j <= LOOSE ? 0 : Number.POSITIVE_INFINITY));
  let previousSteps = new Float64Array(STEPS + 1);
  for (let i = 1; i <= STEPS; i += 1) {
    const current = new Float64Array(STEPS + 1).fill(Number.POSITIVE_INFINITY);
    const steps = new Float64Array(STEPS + 1);
    if (i <= LOOSE) current[0] = 0;
    for (let j = Math.max(1, i - BAND); j <= Math.min(STEPS, i + BAND); j += 1) {
      let sum = 0;
      for (let k = 0, x = (i - 1) * PER_STEP, y = (j - 1) * PER_STEP; k < PER_STEP; k += 1) sum += (a[x + k]! - b[y + k]!) ** 2;
      const [both, up, left] = [previous[j - 1]!, previous[j]!, current[j - 1]!];
      const from = Math.min(both, up, left);
      current[j] = from + Math.sqrt(sum);
      steps[j] = 1 + (from === both ? previousSteps[j - 1]! : from === up ? previousSteps[j]! : steps[j - 1]!);
      if ((i === STEPS && j >= STEPS - LOOSE) || (j === STEPS && i >= STEPS - LOOSE)) best = Math.min(best, current[j]! / steps[j]!);
    }
    previous = current;
    previousSteps = steps;
  }
  return best;
}

/** How far apart two takes of the same sign usually are (median, tuning signers). */
const USUAL_PATH = 0.48;

/** 0 = the same movement, about 1 = the same sign made again. */
export function signDistance(attempt: SignPrint, example: SignPrint): number {
  return Math.min(...attempt.ways.flatMap((mine) => example.ways.map((other) => pathDistance(mine.path, other.path) / USUAL_PATH + mine.costs + other.costs)));
}
