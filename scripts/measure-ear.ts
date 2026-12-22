/**
 * How well does the ear recognise ONE person's own words from few examples?
 *
 *   node scripts/measure-ear.ts <speech_commands_v0.02 directory> [tune|test] [speakers] [file for all distances]
 *
 * Google's Speech Commands (CC BY 4.0) has people saying the same words five
 * times. Each person teaches 10 of their words with 1 or 3 takes; takes 4 and 5
 * are the attempts. The rest of their words were never taught and must be
 * refused. Every take is played into a microphone that is already running, in
 * pieces of 50 ms, and cut out of it by the app's own `SoundCutter`; what the
 * cutter does not find counts as not recognised.
 *
 * - clean: before and after the word is the background of the recording itself
 * - backwards: every clip in reverse, sounds no listener and no speech
 *   recogniser understands, but which the person repeats consistently
 * - noisy: household noise 10 dB below the attempt, there all the time
 * - tap turned on: the noise, 15 dB below, begins while she speaks and stays
 * - in pieces: the word falls apart into two halves, with another pause between them every time
 * - others talk: another person says a word before or after her, 0.2 to 1.2 s apart
 *
 * The "tune" people were used to choose scales and thresholds, the "test"
 * people only for the numbers in docs/recognition.md. The collection holds
 * some recordings twice; a take that is a copy of another one is left out.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { SoundCutter } from "../src/ear/cutter.ts";
import { BANDS, FRAME_MS } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { examplePrint, soundDistance, readings, soundPrint, type Utterance } from "../src/ear/print.ts";
import { Attention, hers } from "../src/mind/attention.ts";
import { decide, OFFER_FROM, SURE_FROM } from "../src/mind/decide.ts";

type Way = "clean" | "backwards" | "noisy" | "tap turned on" | "in pieces" | "others talk";
const WAYS: readonly Way[] = ["clean", "backwards", "noisy", "tap turned on", "in pieces", "others talk"];
const RATE = 16_000;
const TAUGHT = 10;

/** A fixed pseudo-random order, so that every run measures the same. */
function shuffled<T>(items: readonly T[], seed: string): T[] {
  let state = [...seed].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) | 0, 7);
  const next = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 0) / 2 ** 32;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function readWav(path: string): Float32Array {
  const file = readFileSync(path);
  const at = file.indexOf("data", 12, "latin1") + 8;
  const count = Math.min(file.readUInt32LE(at - 4), file.length - at) >> 1;
  return Float32Array.from({ length: count }, (_, i) => file.readInt16LE(at + i * 2) / 32768);
}

interface Row { readonly way: Way; readonly shots: number; readonly truth: number; readonly order: readonly number[]; readonly chance: number; /** Chance of the right word. */ readonly right: number; readonly ms: number; readonly distance: readonly number[] }

/** The quietest moment of a clip, to go on with before and after it. */
function background(clip: Float32Array): Float32Array {
  const size = 2400;
  let best = Number.POSITIVE_INFINITY;
  let from = 0;
  for (let at = 0; at + size <= clip.length; at += 400) {
    let sum = 0;
    for (let i = 0; i < size; i += 1) sum += clip[at + i]! ** 2;
    if (sum < best && sum > 0) { best = sum; from = at; }
  }
  return clip.slice(from, from + size);
}
/** `count` samples of it, forwards and backwards in turn, so that there is no jump. */
const lasting = (piece: Float32Array, count: number): Float32Array => Float32Array.from({ length: count }, (_, i) => { const at = i % (2 * piece.length); return piece[at < piece.length ? at : 2 * piece.length - 1 - at]!; });

/** From where to where the clip is louder than a tenth of its loudest moment. */
function soundOf(clip: Float32Array): { readonly from: number; readonly to: number } {
  const power = Array.from({ length: Math.floor(clip.length / 160) }, (_, t) => Math.sqrt(clip.subarray(t * 160, (t + 1) * 160).reduce((sum, x) => sum + x * x, 0)));
  const loud = Math.max(...power) / 10;
  return { from: power.findIndex((x) => x > loud) * 160, to: (power.findLastIndex((x) => x > loud) + 1) * 160 };
}

/** Where the word can be taken apart: its quietest moment between a third and two thirds of its sound. */
function middleOf(clip: Float32Array): number {
  const power = Array.from({ length: clip.length / 160 }, (_, t) => clip.subarray(t * 160, (t + 1) * 160).reduce((sum, x) => sum + x * x, 0));
  const all = power.reduce((sum, x) => sum + x, 0);
  let [sum, best] = [0, -1];
  power.forEach((x, t) => { sum += x; if (sum > all / 3 && sum < (2 * all) / 3 && (best < 0 || x < power[best]!)) best = t; });
  return Math.max(1, best) * 160;
}

interface Reading { readonly sound: Utterance; readonly piece?: number }
/** Plays samples into the app's cutter like a microphone does, until the attempt is over. */
function heard(samples: Float32Array): { readonly ms: readonly number[]; readonly readings: readonly Reading[] } {
  const cutter = new SoundCutter();
  const attention = new Attention<Utterance, never>();
  for (let at = 0; at < samples.length; at += 800) {
    const one = cutter.push(samples.subarray(at, at + 800));
    const now = (at / RATE) * 1000;
    if (one !== null) attention.heard({ what: one, ms: (one.mel.length / BANDS) * FRAME_MS }, now);
    const done = attention.complete(at + 800 >= samples.length ? Number.MAX_SAFE_INTEGER : now, { sound: cutter.speaking, sign: false });
    if (done !== null) return { ms: done.sounds.map((sound) => sound.ms), readings: done.sounds.flatMap(({ what }, piece) => readings(what).map((sound, i) => ({ sound, ...(i === 0 ? { piece } : {}) }))).slice(0, 6) };
  }
  return { ms: [], readings: [] };
}

function measure(root: string, people: readonly { id: string; words: Record<string, string[]> }[]): Row[] {
  const model = readFileSync(new URL("../public/models/ear.bin", import.meta.url));
  const ear = new Ear(model.buffer.slice(model.byteOffset, model.byteOffset + model.byteLength));
  const noises = ["doing_the_dishes", "dude_miaowing", "running_tap", "exercise_bike"].map((name) => readWav(join(root, "_background_noise_", `${name}.wav`)));
  const rows: Row[] = [];
  for (const { id, words } of people) {
    const names = shuffled(Object.keys(words).sort(), id);
    for (const way of WAYS) {
      const say = (word: string, take: number, as: Way): ReturnType<typeof heard> => {
        const clip = new Float32Array(RATE);
        clip.set(readWav(join(root, word, words[word]![take]!)).subarray(0, RATE));
        if (as === "backwards") clip.reverse();
        const own = Math.sqrt(clip.reduce((sum, x) => sum + x * x, 0) / clip.length);
        const quiet = background(clip);
        const seed = id.charCodeAt(0) + take + word.length;
        const cut = as === "in pieces" ? middleOf(clip) : 0;
        const pause = as === "in pieces" ? Math.round((0.15 + 0.1 * ((id.charCodeAt(2) + 7 * take + word.charCodeAt(0)) % 5)) * RATE) : 0;
        const [before, after] = [(as === "others talk" ? 3.5 : 1.5) * RATE, (as === "tap turned on" || as === "others talk" ? 6 : 1.6) * RATE];
        const samples = lasting(quiet, before + clip.length + pause + after);
        if (as === "others talk") {
          const other = people[(people.findIndex((one) => one.id === id) + 1) % people.length]!;
          const theirs = Object.keys(other.words).sort();
          const reply = readWav(join(root, theirs[seed % theirs.length]!, other.words[theirs[seed % theirs.length]!]![take]!));
          const [mine, others] = [soundOf(clip), soundOf(reply)];
          const pause = Math.round((0.2 + 0.25 * ((id.charCodeAt(2) + word.charCodeAt(0) + take) % 5)) * RATE);
          const at = seed % 2 === 0 ? before + mine.to + pause : before + mine.from - pause - (others.to - others.from);
          const level = own / Math.sqrt(reply.reduce((sum, x) => sum + x * x, 0) / reply.length + 1e-9);
          for (let i = others.from; i < others.to; i += 1) samples[at + i - others.from] = samples[at + i - others.from]! + level * reply[i]!;
        }
        samples.set(clip.subarray(0, cut), before);
        samples.set(clip.subarray(cut), before + cut + pause);
        if (as === "noisy" || as === "tap turned on") {
          const noise = as === "noisy" ? noises[seed % noises.length]! : noises[2]!;
          const from = (id.charCodeAt(1) * 9973 * (take + 1)) % (noise.length - samples.length);
          let other = 0;
          for (let i = 0; i < samples.length; i += 1) other += noise[from + i]! ** 2 / samples.length;
          const gain = (own / Math.sqrt(other + 1e-9)) * 10 ** (-(as === "noisy" ? 10 : 15) / 20);
          for (let i = as === "noisy" ? 0 : before + Math.round(RATE * (0.4 + 0.05 * (seed % 5))); i < samples.length; i += 1) samples[i] = samples[i]! + gain * noise[from + i]!;
        }
        return heard(samples);
      };
      const taught = names.slice(0, TAUGHT).map((word) => [0, 1, 2].map((take) => {
        const example = say(word, take, way === "noisy" || way === "tap turned on" || way === "others talk" ? "clean" : way);
        return example.readings.length === 0 ? null : examplePrint(example.readings[hers(example.ms, example.readings.map(({ piece }) => ({ ...(piece === undefined ? {} : { piece }), chance: 0 })))]!.sound, ear);
      }));
      names.forEach((word, index) => {
        for (const take of [3, 4]) {
          const said = say(word, take, way);
          const attempts = said.readings.map(({ sound }) => soundPrint(sound, ear));
          for (const shots of [1, 3]) {
            const distances = attempts.map((attempt) => taught.map((takes) => Math.min(...takes.slice(0, shots).map((e) => (e === null ? Number.POSITIVE_INFINITY : soundDistance(attempt, e))))));
            const all = distances.map((distance) => decide(distance.map((sound, i) => ({ wordId: String(i), sound }))));
            const best = hers(said.ms, said.readings.map(({ piece }, i) => ({ ...(piece === undefined ? {} : { piece }), chance: all[i]![0]!.chance })));
            const chosen = said.readings[best];
            const distance = distances[best] ?? taught.map(() => Number.POSITIVE_INFINITY);
            const guesses = all[best] ?? decide(distance.map((sound, i) => ({ wordId: String(i), sound })));
            const order = guesses.map((guess) => Number(guess.wordId));
            rows.push({ way, shots, truth: index < TAUGHT ? index : -1, order: order.slice(0, 3), chance: guesses[0]!.chance, right: guesses.find((guess) => Number(guess.wordId) === index)?.chance ?? 0, ms: chosen === undefined ? 0 : (chosen.sound.mel.length / BANDS) * FRAME_MS, distance });
          }
        }
      });
    }
  }
  return rows;
}

if (!isMainThread) {
  const { root, people } = workerData as { root: string; people: { id: string; words: Record<string, string[]> }[] };
  parentPort!.postMessage(measure(root, people));
} else {
  const root = process.argv[2];
  if (root === undefined) throw new Error("usage: node scripts/measure-ear.ts <speech commands directory> [tune|test] [speakers]");
  const part = process.argv[3] ?? "test";
  const limit = Number(process.argv[4] ?? 30);
  const people = new Map<string, Record<string, string[]>>();
  const seen = new Set<string>();
  for (const word of readdirSync(root).filter((name) => !name.startsWith("_") && !name.includes(".") && name !== "LICENSE").sort()) {
    for (const file of readdirSync(join(root, word)).sort()) {
      const [id] = file.split("_nohash_");
      const words = people.get(id!) ?? {};
      (words[word] ??= []).push(file);
      people.set(id!, words);
    }
  }
  const enough = (words: Record<string, string[]>): Record<string, string[]> => Object.fromEntries(Object.entries(words).filter(([, files]) => files.length >= 5));
  const fresh = (word: string, files: readonly string[]): string[] => files.filter((file) => {
    const digest = createHash("sha256").update(readFileSync(join(root, word, file))).digest("hex");
    if (seen.has(digest)) return false;
    seen.add(digest);
    return true;
  });
  const many = (words: Record<string, string[]>): boolean => Object.keys(words).length >= 16;
  const able = [...people].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([id, words]) => ({ id, words: enough(words) })).filter(({ words }) => many(words))
    .map(({ id, words }) => ({ id, words: enough(Object.fromEntries(Object.entries(words).map(([word, files]) => [word, fresh(word, files)]))) })).filter(({ words }) => many(words));
  const order = shuffled(able, "people");
  const chosen = part === "tune" ? order.slice(0, limit) : order.slice(-limit);
  const lanes = 4;
  const rows = (await Promise.all(Array.from({ length: lanes }, (_, lane) => new Promise<Row[]>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { root, people: chosen.filter((_, i) => i % lanes === lane) } });
    worker.once("message", resolve);
    worker.once("error", reject);
  })))).flat();
  const share = (items: readonly Row[], yes: (row: Row) => boolean): string => `${((100 * items.filter(yes).length) / items.length).toFixed(1)}%`;
  console.log(`${part}: ${chosen.length} people, ${TAUGHT} taught words each`);
  for (const way of WAYS) {
    for (const shots of [1, 3]) {
      const mine = rows.filter((row) => row.way === way && row.shots === shots);
      const known = mine.filter((row) => row.truth >= 0);
      const unknown = mine.filter((row) => row.truth < 0);
      const limit5 = unknown.map((row) => row.chance).sort((a, b) => b - a)[Math.floor(unknown.length * 0.05)]!;
      const right = (row: Row): boolean => row.ms > 0 && row.order[0] === row.truth;
      console.log([
        `${way}, ${shots} example${shots > 1 ? "s" : ""}`.padEnd(24),
        `right first ${share(known, right)}`, `offered: the right one ${share(known, (row) => row.order.includes(row.truth) && row.right >= OFFER_FROM)}, only wrong ones ${share(known, (row) => row.chance >= OFFER_FROM && !(row.order.includes(row.truth) && row.right >= OFFER_FROM))}, an untaught word ${share(unknown, (row) => row.chance >= OFFER_FROM)}`,
        `"sure": right ${share(known, (row) => right(row) && row.chance >= SURE_FROM)}, wrong ${share(known, (row) => !right(row) && row.chance >= SURE_FROM)}, untaught ${share(unknown, (row) => row.chance >= SURE_FROM)}`,
        `at 5% untaught: right ${share(known, (row) => right(row) && row.chance > limit5)}`,
        `not heard ${share(mine, (row) => row.ms === 0)}, too long ${share(mine, (row) => row.ms > 2500)}`,
        `(${known.length}/${unknown.length})`,
      ].join(" | "));
    }
  }
  const dump = process.argv[5];
  if (dump !== undefined) writeFileSync(dump, JSON.stringify(rows));
}
