/**
 * From one utterance to a "sound print", and how far two of them are apart.
 *
 * Two different ears listen, because they make different mistakes
 * (measured, docs/recognition.md):
 * - the pretrained network (`net.ts`) hears speech-like differences and
 *   forgives another day, mood or room;
 * - a plain comparison of the spectrum over time (MFCC + time warping) knows
 *   nothing about speech, and is the better one for sounds no language has.
 */
import type { SoundTrace } from "../data/types.ts";
import { CENTRE } from "./centre.ts";
import { BANDS } from "./mel.ts";
import { EMBEDDING, REACH, type Ear } from "./net.ts";

/** Silence put around the utterance, so that every part of it is seen in the middle of the network's view. */
const PAD = 60;
const CEPSTRA = 13;
const TRACE = CEPSTRA * 2;
const PARTS = 4;
const VIEW = PARTS * EMBEDDING;

export interface SoundPrint {
  /**
   * The network's view: whole utterance, then its beginning, middle and end;
   * `PARTS * EMBEDDING` numbers of length 1. Examples have a second view of
   * the same utterance with some noise added, because the kitchen is louder
   * than the evening on which a word was taught.
   */
  readonly voice: Float32Array;
  /** The spectrum over time: `TRACE` numbers per 10 ms. */
  readonly trace: Float32Array;
  readonly frames: number;
}

function percentile(values: Float32Array, share: number): number {
  const sorted = Float32Array.from(values).sort();
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.min(sorted.length - 1, low + 1)]! - sorted[low]!) * (at - low);
}

/** The mean of each frame's bands: how loud it is. */
export function loudness(mel: Float32Array): Float32Array {
  const frames = mel.length / BANDS;
  const out = new Float32Array(frames);
  for (let t = 0; t < frames; t += 1) {
    let sum = 0;
    for (let b = 0; b < BANDS; b += 1) sum += mel[t * BANDS + b]!;
    out[t] = sum / BANDS;
  }
  return out;
}

/** A pause inside a word up to this long keeps the word in one piece: syllables may come one by one. */
export const LONGEST_PAUSE_FRAMES = 35;
export const SHORTEST_SOUND_FRAMES = 8;

/** Where in the frames the utterance is, or null when nothing stands out from the background. */
export function findUtterance(mel: Float32Array): { readonly from: number; readonly to: number } | null {
  const level = loudness(mel);
  if (level.length < SHORTEST_SOUND_FRAMES) return null;
  const quiet = percentile(level, 0.1);
  const loud = percentile(level, 0.97);
  // Less than 4 dB above the background is no utterance.
  if (loud - quiet < 0.46) return null;
  const threshold = quiet + 0.3 * (loud - quiet);
  let best: { from: number; to: number; weight: number } | null = null;
  let from = -1;
  let last = -1;
  let weight = 0;
  const close = (): void => {
    if (from >= 0 && last - from + 1 >= SHORTEST_SOUND_FRAMES / 2 && (best === null || weight > best.weight)) best = { from, to: last + 1, weight };
  };
  for (let t = 0; t < level.length; t += 1) {
    if (level[t]! <= threshold) continue;
    if (from < 0 || t - last > LONGEST_PAUSE_FRAMES) {
      close();
      from = t;
      weight = 0;
    }
    last = t;
    weight += level[t]! - quiet;
  }
  close();
  const found = best as { from: number; to: number; weight: number } | null;
  if (found === null) return null;
  return { from: Math.max(0, found.from - 4), to: Math.min(level.length, found.to + 4) };
}

/** What is stored of an utterance: its own mel frames plus the background in each band. */
export interface Utterance { readonly mel: Float32Array; readonly background: Float32Array }

export function cutUtterance(mel: Float32Array): Utterance | null {
  const found = findUtterance(mel);
  if (found === null) return null;
  const frames = mel.length / BANDS;
  const background = new Float32Array(BANDS);
  const column = new Float32Array(frames);
  for (let b = 0; b < BANDS; b += 1) {
    for (let t = 0; t < frames; t += 1) column[t] = mel[t * BANDS + b]!;
    background[b] = percentile(column, 0.1);
  }
  return { mel: mel.slice(found.from * BANDS, found.to * BANDS), background };
}

const cosines = Float32Array.from({ length: CEPSTRA * BANDS }, (_, i) => {
  const k = Math.floor(i / BANDS);
  const b = i % BANDS;
  return Math.sqrt((k === 0 ? 1 : 2) / BANDS) * Math.cos((Math.PI * k * (2 * b + 1)) / (2 * BANDS));
});

/** 13 cepstra and their slope per frame; each cepstrum with mean 0 and spread 1 over the utterance, so loudness and microphone matter less. */
function traceOf(mel: Float32Array): Float32Array {
  const frames = mel.length / BANDS;
  const out = new Float32Array(frames * TRACE);
  for (let k = 0; k < CEPSTRA; k += 1) {
    let mean = 0;
    for (let t = 0; t < frames; t += 1) {
      let sum = 0;
      for (let b = 0; b < BANDS; b += 1) sum += mel[t * BANDS + b]! * cosines[k * BANDS + b]!;
      out[t * TRACE + k] = sum;
      mean += sum / frames;
    }
    let spread = 0;
    for (let t = 0; t < frames; t += 1) spread += (out[t * TRACE + k]! - mean) ** 2 / frames;
    const scale = 1 / (Math.sqrt(spread) + 1e-3);
    for (let t = 0; t < frames; t += 1) out[t * TRACE + k] = (out[t * TRACE + k]! - mean) * scale;
    for (let t = 0; t < frames; t += 1) {
      const before = Math.max(0, t - 1);
      const after = Math.min(frames - 1, t + 1);
      out[t * TRACE + CEPSTRA + k] = after === before ? 0 : (out[after * TRACE + k]! - out[before * TRACE + k]!) / (after - before);
    }
  }
  return out;
}

function voiceOf({ mel, background }: Utterance, ear: Ear): Float32Array {
  const frames = mel.length / BANDS;
  const total = Math.max(REACH, frames + 2 * PAD);
  const padded = new Float32Array(total * BANDS);
  for (let t = 0; t < total; t += 1) padded.set(background, t * BANDS);
  padded.set(mel, PAD * BANDS);
  const rows = ear.embed(padded);
  const count = rows.length / EMBEDDING;
  const voice = new Float32Array(VIEW);
  for (let part = 0; part < PARTS; part += 1) {
    let total = 0;
    for (let t = 0; t < count; t += 1) {
      const at = (t + 0.5) / count;
      const weight = part === 0 ? 1 : Math.exp(-(((at - (2 * part - 1) / 6) / 0.18) ** 2) / 2);
      total += weight;
      for (let i = 0; i < EMBEDDING; i += 1) voice[part * EMBEDDING + i] = voice[part * EMBEDDING + i]! + weight * (rows[t * EMBEDDING + i]! - CENTRE[i]!);
    }
    for (let i = 0; i < EMBEDDING; i += 1) voice[part * EMBEDDING + i] = voice[part * EMBEDDING + i]! / total;
  }
  const length = Math.hypot(...voice) || 1;
  return voice.map((value) => value / length);
}

/** The utterance as it would sound with noise 10 dB below it. The noise is the same every time. */
function withNoise({ mel, background }: Utterance): Utterance {
  let power = 0;
  for (const value of mel) power += Math.exp(2 * value) / mel.length;
  const level = Math.sqrt(power / 10);
  let state = 1;
  const flicker = (): number => 0.5 + (state = (state * 16807) % 2147483647) / 2147483647;
  const add = (value: number, noise: number): number => Math.log(Math.hypot(Math.exp(value), noise));
  return { mel: mel.map((value) => add(value, level * flicker())), background: background.map((value) => add(value, level)) };
}

/** What an attempt sounds like. */
export function soundPrint(utterance: Utterance, ear: Ear): SoundPrint {
  return { voice: voiceOf(utterance, ear), trace: traceOf(utterance.mel), frames: utterance.mel.length / BANDS };
}

/** What a taught example sounds like, in quiet and in noise. `voice` from an earlier listening saves the slow part. */
export function examplePrint(utterance: Utterance, ear: Ear, voice?: Float32Array): SoundPrint {
  let both = voice;
  if (both?.length !== 2 * VIEW) {
    both = new Float32Array(2 * VIEW);
    both.set(voiceOf(utterance, ear));
    both.set(voiceOf(withNoise(utterance), ear), VIEW);
  }
  return { voice: both, trace: traceOf(utterance.mel), frames: utterance.mel.length / BANDS };
}

const KEPT = 1000;
const small = (values: Float32Array): Int16Array => Int16Array.from(values, (value) => Math.max(-32767, Math.min(32767, Math.round(value * KEPT))));

/** The form an utterance is stored in. */
export function pack({ mel, background }: Utterance): SoundTrace { return { v: 1, mel: small(mel), background: small(background) }; }
export function unpack({ mel, background }: SoundTrace): Utterance {
  return { mel: Float32Array.from(mel, (value) => value / KEPT), background: Float32Array.from(background, (value) => value / KEPT) };
}

/** Time warping: the mean cost along the cheapest way through both, whatever their lengths. */
export function warp(rowsA: number, rowsB: number, cost: (a: number, b: number) => number): number {
  let previous = new Float64Array(rowsB + 1).fill(Number.POSITIVE_INFINITY);
  let previousSteps = new Float64Array(rowsB + 1);
  previous[0] = 0;
  for (let a = 1; a <= rowsA; a += 1) {
    const current = new Float64Array(rowsB + 1).fill(Number.POSITIVE_INFINITY);
    const steps = new Float64Array(rowsB + 1);
    for (let b = 1; b <= rowsB; b += 1) {
      const here = cost(a - 1, b - 1);
      const both = previous[b - 1]!;
      const up = previous[b]!;
      const left = current[b - 1]!;
      if (both <= up && both <= left) { current[b] = both + here; steps[b] = previousSteps[b - 1]! + 1; }
      else if (up <= left) { current[b] = up + here; steps[b] = previousSteps[b]! + 1; }
      else { current[b] = left + here; steps[b] = steps[b - 1]! + 1; }
    }
    previous = current;
    previousSteps = steps;
  }
  return previous[rowsB]! / previousSteps[rowsB]!;
}

/** The nearer one of the example's views counts. */
function voiceDistance(attempt: SoundPrint, example: SoundPrint): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let from = 0; from < example.voice.length; from += VIEW) {
    let dot = 0;
    for (let i = 0; i < VIEW; i += 1) dot += attempt.voice[i]! * example.voice[from + i]!;
    nearest = Math.min(nearest, 1 - dot);
  }
  return nearest;
}

function traceDistance(a: SoundPrint, b: SoundPrint): number {
  return warp(a.frames, b.frames, (x, y) => {
    let sum = 0;
    for (let i = 0; i < TRACE; i += 1) sum += (a.trace[x * TRACE + i]! - b.trace[y * TRACE + i]!) ** 2;
    return Math.sqrt(sum);
  });
}

/** How far apart two takes of the same word usually are (median, Speech Commands, tuning speakers), so that both ears count on one scale. */
const VOICE_USUAL = 0.106;
const TRACE_USUAL = 3.61;

/** 0 = the same recording, about 1 = the same word said again. */
export function soundDistance(attempt: SoundPrint, example: SoundPrint): number {
  return (voiceDistance(attempt, example) / VOICE_USUAL + traceDistance(attempt, example) / TRACE_USUAL) / 2;
}
