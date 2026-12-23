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
import { EMBEDDING, LONGEST, REACH, type Ear } from "./net.ts";
import { Warp } from "../net/machine.ts";

/** Silence put around the utterance, so that every part of it is seen in the middle of the network's view. */
export const PAD = 60;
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
}

function percentile(values: Float32Array, share: number): number {
  const sorted = Float32Array.from(values).sort();
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.min(sorted.length - 1, low + 1)]! - sorted[low]!) * (at - low);
}

/** Microphones that send nothing at all in silence: no room is quieter than this. Higher, and a soft voice at the other end of the table would count as the room. */
const QUIETEST = Math.log(0.008);

/** What the room sounds like, band by band: louder than this for `share` of the frames. */
export function roomOf(mel: Float32Array, share: number): Float32Array {
  const frames = mel.length / BANDS;
  const column = new Float32Array(frames);
  return Float32Array.from({ length: BANDS }, (_, b) => {
    for (let t = 0; t < frames; t += 1) column[t] = mel[t * BANDS + b]!;
    return Math.max(QUIETEST, percentile(column, share));
  });
}

/**
 * How much a frame stands out from the room, 0 = not at all, one unit = 8.7 dB.
 * Every band is compared with its own noise: a voice fills other bands than
 * a tap does, and so it is still found when both are about equally loud.
 */
export function standsOut(mel: Float32Array, frame: number, room: Float32Array): number {
  let sum = 0;
  for (let b = 0; b < BANDS; b += 1) sum += Math.exp(mel[frame * BANDS + b]! - room[b]!);
  return Math.log(sum / BANDS);
}

/** A pause inside a word up to this long keeps the word in one piece: syllables may come one by one. */
export const LONGEST_PAUSE_FRAMES = 70;
export const SHORTEST_SOUND_FRAMES = 8;
/** A piece before or after a pause belongs to the word when it has at least this share of the weight of the heaviest one. */
const BELONGS = 0.2;
/** Shorter pauses are part of every word: the moment before a "t" or "k". */
const SYLLABLES_APART = 12;

/** A pause this long may also be the one between two people. */
const TWO_VOICES = 16;
/** After a pause this long the rest of a taught example may be praise. */
const PRAISED = 35;
/** The longest pause inside an utterance, in frames. */
export interface Gap { readonly from: number; readonly to: number }

/** Where in the frames the utterance is, or null when nothing stands out from the background. */
export function findUtterance(mel: Float32Array, room = roomOf(mel, 0.2)): { readonly from: number; readonly to: number; readonly apart?: Gap } | null {
  const level = Float32Array.from({ length: mel.length / BANDS }, (_, t) => standsOut(mel, t, room));
  if (level.length < SHORTEST_SOUND_FRAMES) return null;
  const loud = percentile(level, 0.97);
  // About 5 dB above the background is no utterance.
  if (loud < 0.6) return null;
  const threshold = 0.3 * loud;
  const pieces: { from: number; to: number; weight: number }[] = [];
  let quiet = Number.POSITIVE_INFINITY;
  level.forEach((value, t) => {
    if (value <= threshold) { quiet += 1; return; }
    if (quiet > SYLLABLES_APART) pieces.push({ from: t, to: t + 1, weight: 0 });
    const piece = pieces.at(-1)!;
    piece.to = t + 1;
    piece.weight += value;
    quiet = 0;
  });
  const whole = pieces.filter((piece) => piece.to - piece.from >= SHORTEST_SOUND_FRAMES / 2);
  if (whole.length === 0) return null;
  const heaviest = whole.reduce((best, one) => (one.weight > best.weight ? one : best));
  let [first, last] = [whole.indexOf(heaviest), whole.indexOf(heaviest)];
  const joins = (piece: { readonly weight: number } | undefined, pause: number): boolean => piece !== undefined && pause <= LONGEST_PAUSE_FRAMES && piece.weight >= BELONGS * heaviest.weight;
  while (first > 0 && joins(whole[first - 1], whole[first]!.from - whole[first - 1]!.to)) first -= 1;
  while (joins(whole[last + 1], (whole[last + 1]?.from ?? 0) - whole[last]!.to)) last += 1;
  let apart: Gap | undefined;
  for (let i = first; i < last; i += 1) {
    const [from, to] = [whole[i]!.to, whole[i + 1]!.from];
    if (to - from >= TWO_VOICES && to - from > (apart === undefined ? 0 : apart.to - apart.from)) apart = { from, to };
  }
  return { from: Math.max(0, whole[first]!.from - 4), to: Math.min(level.length, whole[last]!.to + 4), ...(apart === undefined ? {} : { apart }) };
}

/** What is stored of an utterance: its own mel frames plus the background in each band. `apart` is where it could be two. */
export interface Utterance { readonly mel: Float32Array; readonly background: Float32Array; readonly apart?: Gap }

/** `room` is what was heard before it, if that is known. */
export function cutUtterance(mel: Float32Array, room?: Float32Array): Utterance | null {
  const found = findUtterance(mel, room);
  if (found === null) return null;
  const frames = mel.length / BANDS;
  const background = new Float32Array(BANDS);
  const column = new Float32Array(frames);
  for (let b = 0; b < BANDS; b += 1) {
    for (let t = 0; t < frames; t += 1) column[t] = mel[t * BANDS + b]!;
    background[b] = percentile(column, 0.1);
  }
  return { mel: mel.slice(found.from * BANDS, found.to * BANDS), background, ...(found.apart === undefined ? {} : { apart: { from: found.apart.from - found.from, to: found.apart.to - found.from } }) };
}

const SHORTEST_PART = 2 * SHORTEST_SOUND_FRAMES;
/** The utterance, and what comes before and after its longest pause: her word may have been answered at once. */
export function readings(utterance: Utterance): Utterance[] {
  const { mel, background, apart } = utterance;
  if (apart === undefined) return [utterance];
  const parts = [mel.slice(0, (apart.from + 4) * BANDS), mel.slice((apart.to - 4) * BANDS)];
  return [utterance, ...parts.filter((part) => part.length / BANDS >= SHORTEST_PART).map((part) => ({ mel: part, background }))];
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
  return { voice: voiceOf(utterance, ear), trace: traceOf(utterance.mel) };
}

const KEPT = 1000;
const small = (values: Float32Array): Int16Array => Int16Array.from(values, (value) => Math.max(-32767, Math.min(32767, Math.round(value * KEPT))));

/** The form an utterance is stored in. */
export function pack({ mel, background, apart }: Utterance): SoundTrace {
  const pausesAt = apart !== undefined && apart.to - apart.from > PRAISED && apart.from + 4 >= SHORTEST_PART ? apart.from + 4 : undefined;
  return { v: 1, mel: small(mel), background: small(background), ...(pausesAt === undefined ? {} : { pausesAt }) };
}
export function unpack({ mel, background }: SoundTrace): Utterance {
  return { mel: Float32Array.from(mel, (value) => value / KEPT), background: Float32Array.from(background, (value) => value / KEPT) };
}

/**
 * What a taught example sounds like, in quiet and in noise; with a long pause
 * in it also what came before the pause. `voice` holds what the network made
 * of all this, one after the other, and from an earlier listening it saves
 * the slow part.
 */
export function examplePrints(taught: SoundTrace, ear: Ear, voice?: Float32Array): { readonly prints: readonly SoundPrint[]; readonly voice: Float32Array } {
  const whole = unpack(taught);
  const parts = taught.pausesAt === undefined ? [whole] : [whole, { ...whole, mel: whole.mel.slice(0, taught.pausesAt * BANDS) }];
  let all = voice;
  if (all?.length !== parts.length * 2 * VIEW) {
    all = new Float32Array(parts.length * 2 * VIEW);
    parts.forEach((part, i) => {
      all!.set(voiceOf(part, ear), 2 * i * VIEW);
      all!.set(voiceOf(withNoise(part), ear), (2 * i + 1) * VIEW);
    });
  }
  return { prints: parts.map((part, i) => ({ voice: all!.subarray(2 * i * VIEW, 2 * (i + 1) * VIEW), trace: traceOf(part.mel) })), voice: all };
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

/** Made at the first comparison: the page takes numbers from here, too, and has to start without WebAssembly. */
let traces: Warp | undefined;

/** How far apart two takes of the same word usually are (median, Speech Commands, tuning speakers), so that both ears count on one scale. */
const VOICE_USUAL = 0.106;
const TRACE_USUAL = 3.61;

/** So far apart, the voice alone rules a word out. Then the slow comparison is left out, and what it says about other words is put in its place. */
const TOO_FAR = 6;
const TRACE_OF_OTHERS = 1.4;

/** 0 = the same recording, about 1 = the same word said again. */
export function soundDistance(attempt: SoundPrint, example: SoundPrint): number {
  const voice = voiceDistance(attempt, example) / VOICE_USUAL;
  return (voice + (voice >= TOO_FAR ? TRACE_OF_OTHERS : (traces ??= new Warp(LONGEST, { width: TRACE })).distance(attempt.trace, example.trace) / TRACE_USUAL)) / 2;
}
