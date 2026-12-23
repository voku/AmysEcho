/**
 * Made-up sounds and signs for the tests. Nothing here comes from a person:
 * sounds are humming with moving overtones, signs are a drawn hand on a path.
 */
import { readFileSync } from "node:fs";
import { SAMPLE_RATE } from "../src/ear/mel.ts";
import { BODY_POINTS, type Look, type Point } from "../src/eye/trace.ts";

export function modelFile(name: string): ArrayBuffer {
  const bytes = readFileSync(new URL(`../public/models/${name}`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** The same numbers on every machine. */
export function dice(seed: number): () => number {
  let state = seed % 2147483647 || 1;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

export type Syllable = readonly [ms: number, low: number, high: number];
/** Words of no language: each syllable has a length and two overtone places in Hz. */
export const WORDS: Record<string, readonly Syllable[]> = {
  bamu: [[180, 700, 1200], [60, 300, 900], [260, 320, 800]],
  kiti: [[120, 300, 2400], [90, 1500, 3200], [150, 280, 2500]],
  loa: [[240, 450, 850], [320, 750, 1250]],
};

/** A spoken word, more or less: a buzzing voice whose overtones are strongest in two moving places. */
export function speak(word: readonly Syllable[], { seed = 1, pitch = 220, pace = 1, loud = 0.3 } = {}): Float32Array {
  const random = dice(seed);
  const shift = 1 + (random() - 0.5) * 0.06;
  const pieces = word.map(([ms, low, high]) => ({ count: Math.round((ms * pace * SAMPLE_RATE) / 1000), low: low * shift, high: high * shift }));
  const out = new Float32Array(pieces.reduce((sum, piece) => sum + piece.count, 0));
  const near = (hz: number, place: number): number => Math.exp(-(((hz - place) / (120 + place * 0.08)) ** 2));
  let at = 0;
  let phase = 0;
  pieces.forEach((piece, index) => {
    const next = pieces[index + 1] ?? piece;
    for (let i = 0; i < piece.count; i += 1, at += 1) {
      const share = i / piece.count;
      const [low, high] = [piece.low + (next.low - piece.low) * share ** 3, piece.high + (next.high - piece.high) * share ** 3];
      phase += (2 * Math.PI * pitch * (1 - 0.15 * (at / out.length))) / SAMPLE_RATE;
      let sum = 0;
      for (let k = 1; k * pitch < 3800; k += 1) sum += (near(k * pitch, low) + 0.6 * near(k * pitch, high) + 0.02) * Math.sin(k * phase);
      out[at] = loud * sum * Math.min(1, i / 160, (piece.count - i) / 160 + 0.3) * Math.min(1, (out.length - at) / 400);
    }
  });
  return out;
}

export function room(seconds: number, loud = 0.001, seed = 7): Float32Array {
  const random = dice(seed);
  return Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, () => (random() - 0.5) * 2 * loud);
}

/** The pieces one after another, with the sound of a quiet room under all of it. */
export function together(...pieces: readonly Float32Array[]): Float32Array {
  const out = room(pieces.reduce((sum, piece) => sum + piece.length, 0) / SAMPLE_RATE, 0.001, 11);
  let at = 0;
  for (const piece of pieces) for (const value of piece) out[at] = out[at++]! + value;
  return out;
}

/** An open hand with 21 points, about 0.09 picture heights from wrist to middle knuckle; `curl` 1 is a fist. */
export function hand([x, y]: Point, { curl = 0, side = 1 }: { curl?: number; side?: 1 | -1 } = {}): Point[] {
  const points: Point[] = [[x, y]];
  for (let finger = 0; finger < 5; finger += 1) {
    const angle = -Math.PI / 2 + side * (finger - 2) * 0.28;
    for (let joint = 1; joint <= 4; joint += 1) {
      const reach = 0.05 + (joint - 1) * 0.022;
      const bent = joint > 1 ? curl * (joint - 1) * 0.03 : 0;
      points.push([x + Math.cos(angle) * (reach - bent), y + Math.sin(angle) * (reach - bent) + bent * 0.4]);
    }
  }
  return points;
}

/** Shoulders 0.4 heights apart in the middle of the picture. */
export function body([x, y]: Point = [0.66, 0.55], width = 0.4): (Point | null)[] {
  const points = new Array<Point | null>(BODY_POINTS).fill(null);
  points[0] = [x, y - 0.25];
  points[5] = [x + width / 2, y];
  points[6] = [x - width / 2, y];
  return points;
}

export interface Move { readonly from: Point; readonly to: Point; readonly swing?: number; readonly curl?: number }
/** Movements in picture heights: to the mouth, a wave beside the head, a circle on the chest. */
export const SIGNS: Record<string, Move> = {
  mouth: { from: [0.5, 0.95], to: [0.64, 0.4], curl: 0.8 },
  wave: { from: [0.5, 0.95], to: [0.38, 0.35], swing: 0.12 },
  chest: { from: [0.5, 0.95], to: [0.68, 0.68], swing: 0.05, curl: 1 },
};

/** What the camera sees while one hand rests, makes a sign and rests again. */
export function sign({ from, to, swing = 0, curl = 0 }: Move, { fps = 25, start = 1000, seed = 1, scale = 1, side = "right" as "left" | "right", before = 800, after = 1000, stay = 450, sees = true } = {}): Look[] {
  const random = dice(seed);
  const looks: Look[] = [];
  const way = 450;
  const wander = [(random() - 0.5) * 0.02, (random() - 0.5) * 0.02] as const;
  const length = before + 2 * way + stay + after;
  const smooth = (share: number): number => { const s = Math.min(1, Math.max(0, share)); return s * s * (3 - 2 * s); };
  for (let t = 0; t <= length; t += 1000 / fps) {
    const up = smooth((t - before) / way) - smooth((t - before - way - stay) / way);
    const wiggle = t > before + way && t < before + way + stay ? Math.sin(((t - before - way) / stay) * Math.PI * 4) * swing : 0;
    let x = from[0] + (to[0] - from[0] + wander[0]) * up + wiggle + (random() - 0.5) * 0.002;
    const y = from[1] + (to[1] - from[1] + wander[1]) * up + (random() - 0.5) * 0.002;
    if (side === "left") x = 1.32 - x;
    const about = ([px, py]: Point): Point => [0.66 + (px - 0.66) * scale, 0.55 + (py - 0.55) * scale];
    const points = hand([x, y], { curl: curl * up, side: side === "left" ? -1 : 1 }).map(about);
    looks.push({ at: start + t, left: side === "left" ? points : null, right: side === "right" ? points : null, body: sees ? body(undefined, 0.4 * scale) : null });
  }
  return looks;
}
