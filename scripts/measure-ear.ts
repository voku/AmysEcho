/**
 * How well does the ear recognise ONE person's own words from few examples?
 *
 *   node scripts/measure-ear.ts <speech_commands_v0.02 directory> [tune|test] [speakers] [file for all answers]
 *
 * Google's Speech Commands (CC BY 4.0) has people saying the same words five
 * times. Each person teaches 10 of their words with 1 or 3 takes; takes 4 and 5
 * are the attempts. The rest of their words were never taught and must be
 * refused. Every take is played into a microphone that is already running, in
 * pieces of 50 ms; cutting, comparing and the end of an attempt are the app's
 * own code. What it does not find counts as not recognised.
 *
 * - clean: before and after the word is the background of the recording itself
 * - backwards: every clip in reverse, sounds no listener and no speech
 *   recogniser understands, but which the person repeats consistently
 * - noisy: household noise 10 dB below the attempt, there all the time
 * - tap turned on: the noise, 15 dB below, begins while she speaks and stays
 * - in pieces: the word falls apart into two halves, with another pause between them every time
 * - others talk: another person says a word before or after her, 0.2 to 1.2 s apart
 * - asked first: another person says two words she was not taught, and she answers 1.3 to 3.3 s later
 * - praised: taught with another person's word 0.4 to 0.65 s after each take, asked in quiet
 * - softly: her voice is 60 dB below the loudest a microphone can take
 *
 * The "tune" people were used to choose scales and thresholds, the "test"
 * people only for the numbers in docs/recognition.md. The collection holds
 * some recordings twice; a take that is a copy of another one is left out.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { SILENCE_MS, SoundCutter } from "../src/ear/cutter.ts";
import { BANDS, FRAME_MS } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { pack, readings, type Utterance } from "../src/ear/print.ts";
import type { SoundTrace } from "../src/data/types.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { Attention, type Piece } from "../src/mind/attention.ts";
import { decide, OFFER_FROM, SURE_FROM } from "../src/mind/decide.ts";
import { Mind, type Choice } from "../src/mind/mind.ts";

const WAYS = ["clean", "backwards", "noisy", "tap turned on", "in pieces", "others talk", "asked first", "praised", "softly"] as const;
type Way = (typeof WAYS)[number];
const SHOTS = [1, 3] as const;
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

/** What the next tile would teach when the offer was wrong or there was none. */
type Lesson = "hers" | "somebody else's" | "nothing";
interface Row { readonly way: Way; readonly shots: number; readonly truth: number; readonly order: readonly number[]; readonly chance: number; /** Chance of the right word. */ readonly right: number; readonly heard: boolean; /** Somebody else was answered, before her word began. */ readonly early: boolean; /** From the end of her word to the answer. */ readonly waited: number; readonly lesson: Lesson }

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

type Heard = Piece<readonly SoundTrace[]>;
/** Plays samples into the app like a microphone does, until there is an answer. */
function answerTo(samples: Float32Array, mind: Mind, teaching?: string): { readonly choice: Choice; readonly sounds: readonly Heard[]; readonly at: number } | null {
  const cutter = new SoundCutter();
  const attention = new Attention<readonly SoundTrace[], never>();
  const piece = (one: Utterance, end: number): Heard => ({ what: readings(one).map(pack), ms: (one.mel.length / BANDS) * FRAME_MS, end });
  const none = new Float32Array(800);
  // After the last sample there is silence without end.
  for (let at = 0; at < samples.length + 20 * RATE; at += 800) {
    const now = (at / RATE) * 1000;
    const one = cutter.push(at < samples.length ? samples.subarray(at, at + 800) : none);
    if (one !== null) attention.heard(piece(one, now - SILENCE_MS), now);
    const answer = attention.answer(now, { sound: cutter.speaking, sign: false }, ({ sounds }, last) => {
      const choice = mind.choose(sounds, [], teaching);
      return choice.verdict.kind === "unknown" && teaching === undefined && !last ? null : { choice, sounds };
    }, () => { const rest = cutter.finish(); return rest === null ? null : piece(rest, now); });
    if (answer !== null) return { ...answer, at };
  }
  return null;
}

function measure(root: string, people: readonly { id: string; words: Record<string, string[]> }[]): Row[] {
  const model = (name: string): ArrayBuffer => { const file = readFileSync(new URL(`../public/models/${name}`, import.meta.url)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength); };
  const [ear, hand] = [new Ear(model("ear.bin")), new HandNet(model("hand.bin"))];
  const noises = ["doing_the_dishes", "dude_miaowing", "running_tap", "exercise_bike"].map((name) => readWav(join(root, "_background_noise_", `${name}.wav`)));
  const rows: Row[] = [];
  for (const { id, words } of people) {
    const names = shuffled(Object.keys(words).sort(), id);
    for (const way of WAYS) {
      /** Words of the other person that are in an example, right behind her word. */
      const praise = new Set<string>();
      const say = (word: string, take: number, as: Way): { readonly samples: Float32Array; /** Where her word is. */ readonly from: number; readonly end: number; /** And where the other person speaks. */ readonly others?: { readonly from: number; readonly end: number } } => {
        const clip = new Float32Array(RATE);
        clip.set(readWav(join(root, word, words[word]![take]!)).subarray(0, RATE));
        if (as === "backwards") clip.reverse();
        const own = Math.sqrt(clip.reduce((sum, x) => sum + x * x, 0) / clip.length);
        const quiet = background(clip);
        const seed = id.charCodeAt(0) + take + word.length;
        const cut = as === "in pieces" ? middleOf(clip) : 0;
        const pause = as === "in pieces" ? Math.round((0.15 + 0.1 * ((id.charCodeAt(2) + 7 * take + word.charCodeAt(0)) % 5)) * RATE) : 0;
        // Room and noise go on until every answer has come.
        const [before, after] = [(as === "asked first" ? 7.5 : as === "others talk" ? 3.5 : 1.5) * RATE, 12 * RATE];
        const samples = lasting(quiet, before + clip.length + pause + after);
        const mine = soundOf(clip);
        let others: { from: number; end: number } | undefined;
        samples.set(clip.subarray(0, cut), before);
        samples.set(clip.subarray(cut), before + cut + pause);
        if (as === "others talk" || as === "asked first" || as === "praised") {
          const other = people[(people.findIndex((one) => one.id === id) + 1) % people.length]!;
          const fifth = (id.charCodeAt(2) + word.charCodeAt(0) + take) % 5;
          const all = Object.keys(other.words).sort();
          const untaught = all.filter((one) => !names.slice(0, TAUGHT).includes(one));
          // Praise is a word that nobody asks for later, if there is one.
          const strange = all.filter((one) => !names.includes(one));
          const theirs = as === "others talk" ? all : as === "praised" && strange.length > 0 ? strange : untaught;
          const said = (as === "asked first" ? [seed, seed + 1] : [seed]).map((i) => {
            const one = theirs[i % theirs.length]!;
            if (as === "praised") praise.add(one);
            const reply = readWav(join(root, one, other.words[one]![take]!));
            const level = own / Math.sqrt(reply.reduce((sum, x) => sum + x * x, 0) / reply.length + 1e-9);
            const { from, to } = soundOf(reply);
            return reply.slice(from, to).map((x) => level * x);
          });
          const length = said.reduce((sum, one) => sum + one.length, 0);
          const apart = Math.round((as === "asked first" ? 1.3 + 0.5 * fifth : as === "praised" ? 0.4 + 0.06 * fifth : 0.2 + 0.25 * fifth) * RATE);
          let at = as === "praised" || (as === "others talk" && seed % 2 === 0) ? before + mine.to + apart : before + mine.from - apart - length;
          others = { from: at, end: at + length };
          for (const one of said) { one.forEach((x, i) => { samples[at + i] = samples[at + i]! + x; }); at += one.length; }
        }
        if (as === "noisy" || as === "tap turned on") {
          const noise = as === "noisy" ? noises[seed % noises.length]! : noises[2]!;
          const from = (id.charCodeAt(1) * 9973 * (take + 1)) % (noise.length - samples.length);
          let other = 0;
          for (let i = 0; i < samples.length; i += 1) other += noise[from + i]! ** 2 / samples.length;
          const gain = (own / Math.sqrt(other + 1e-9)) * 10 ** (-(as === "noisy" ? 10 : 15) / 20);
          for (let i = as === "noisy" ? 0 : before + Math.round(RATE * (0.4 + 0.05 * (seed % 5))); i < samples.length; i += 1) samples[i] = samples[i]! + gain * noise[from + i]!;
        }
        if (as === "softly") {
          const gain = 1e-3 / Math.sqrt(clip.subarray(mine.from, mine.to).reduce((sum, x) => sum + x * x, 0) / (mine.to - mine.from));
          samples.forEach((x, i) => { samples[i] = Math.round(x * gain * 32768) / 32768; });
        }
        return { samples, from: before + mine.from, end: before + mine.to + pause, ...(others === undefined ? {} : { others }) };
      };
      const taughtIn: Way = way === "noisy" || way === "tap turned on" || way === "others talk" || way === "asked first" ? "clean" : way;
      const minds = SHOTS.map((shots) => {
        const mind = new Mind(ear, hand);
        for (const word of names.slice(0, TAUGHT)) for (let take = 0; take < shots; take += 1) {
          const sound = answerTo(say(word, take, taughtIn).samples, mind, word)?.choice.attempt.sound;
          if (sound !== undefined) mind.learn({ id: `${word}${take}`, wordId: word, sound });
        }
        return mind;
      });
      names.forEach((word, index) => {
        for (const take of [3, 4]) {
          const said = say(word, take, way === "praised" ? "clean" : way);
          SHOTS.forEach((shots, i) => {
            const answer = answerTo(said.samples, minds[i]!);
            if (way === "praised" && praise.has(word)) return;
            const guesses = decide(answer?.choice.candidates ?? []);
            const piece = answer?.choice.other.piece;
            const kept = piece === undefined ? undefined : answer!.sounds[piece]!;
            const others = said.others === undefined || kept === undefined ? 0 : Math.min(kept.end, (said.others.end / RATE) * 1000) - Math.max(kept.end - kept.ms, (said.others.from / RATE) * 1000);
            // A piece ends a little later than its sound.
            const lesson: Lesson = kept === undefined ? "nothing" : others > 100 ? "somebody else's" : "hers";
            rows.push({
              way, shots, truth: index < TAUGHT ? index : -1, order: guesses.slice(0, 3).map((guess) => names.indexOf(guess.wordId)), chance: guesses[0]?.chance ?? 0,
              right: guesses.find((guess) => guess.wordId === word)?.chance ?? 0, heard: answer !== null, early: answer !== null && answer.at < said.from, waited: answer === null ? 0 : ((answer.at - said.end) / RATE) * 1000, lesson,
            });
          });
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
  const median = (items: readonly Row[]): string => { const all = items.filter((row) => row.heard && !row.early).map((row) => row.waited).sort((a, b) => a - b); return ((all[all.length >> 1] ?? 0) / 1000).toFixed(1); };
  console.log(`${part}: ${chosen.length} people, ${TAUGHT} taught words each`);
  for (const way of WAYS) {
    for (const shots of SHOTS) {
      const mine = rows.filter((row) => row.way === way && row.shots === shots);
      const known = mine.filter((row) => row.truth >= 0);
      const unknown = mine.filter((row) => row.truth < 0);
      const limit5 = unknown.map((row) => row.chance).sort((a, b) => b - a)[Math.floor(unknown.length * 0.05)]!;
      const offered = (row: Row): boolean => !row.early && row.order.includes(row.truth) && row.right >= OFFER_FROM;
      const missed = mine.filter((row) => !offered(row));
      const right = (row: Row): boolean => row.heard && !row.early && row.order[0] === row.truth;
      console.log([
        `${way}, ${shots} example${shots > 1 ? "s" : ""}`.padEnd(24),
        `right first ${share(known, right)}`, `offered: the right one ${share(known, offered)}, only wrong ones ${share(known, (row) => row.chance >= OFFER_FROM && !offered(row))}, an untaught word ${share(unknown, (row) => row.chance >= OFFER_FROM)}`,
        `"sure": right ${share(known, (row) => right(row) && row.chance >= SURE_FROM)}, wrong ${share(known, (row) => !right(row) && row.chance >= SURE_FROM)}, untaught ${share(unknown, (row) => row.chance >= SURE_FROM)}`,
        `at 5% untaught: right ${share(known, (row) => right(row) && row.chance > limit5)}`,
        `not heard ${share(mine, (row) => !row.heard)}, answered before she spoke ${share(mine, (row) => row.early)}, else answer after ${median(known)} s, for untaught ones after ${median(unknown)} s`,
        `the next tile teaches: hers ${share(missed, (row) => row.lesson === "hers")}, somebody else's ${share(missed, (row) => row.lesson === "somebody else's")}`,
        `(${known.length}/${unknown.length})`,
      ].join(" | "));
    }
  }
  const dump = process.argv[5];
  if (dump !== undefined) writeFileSync(dump, JSON.stringify(rows));
}
