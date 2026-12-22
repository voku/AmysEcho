/**
 * How well does the ear recognise ONE person's own words from few examples?
 *
 *   node scripts/measure-ear.ts <speech_commands_v0.02 directory> [tune|test] [speakers] [file for all distances]
 *
 * Google's Speech Commands (CC BY 4.0) has people saying the same words five
 * times. Each person teaches 10 of their words with 1 or 3 takes; takes 4 and 5
 * are the attempts; "noisy" adds household noise 10 dB below the attempt. The rest of their words were never taught and must be
 * refused. "backwards" plays every clip in reverse: sounds no listener and no
 * speech recogniser understands, but which the person repeats consistently.
 * The "tune" people were used to choose scales and thresholds, the "test"
 * people only for the numbers in docs/recognition.md. The collection holds
 * some recordings twice; a take that is a copy of another one is left out.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { melFrames } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { cutUtterance, examplePrint, soundDistance, soundPrint, type Utterance } from "../src/ear/print.ts";
import { decide, OFFER_FROM } from "../src/mind/decide.ts";

type Way = "clean" | "backwards" | "noisy";
const WAYS: readonly Way[] = ["clean", "backwards", "noisy"];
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

interface Row { readonly way: Way; readonly shots: number; readonly truth: number; readonly order: readonly number[]; readonly chance: number; readonly distance: readonly number[] }

function measure(root: string, people: readonly { id: string; words: Record<string, string[]> }[]): Row[] {
  const model = readFileSync(new URL("../public/models/ear.bin", import.meta.url));
  const ear = new Ear(model.buffer.slice(model.byteOffset, model.byteOffset + model.byteLength));
  const noises = ["doing_the_dishes", "dude_miaowing", "running_tap", "exercise_bike"].map((name) => readWav(join(root, "_background_noise_", `${name}.wav`)));
  const rows: Row[] = [];
  for (const { id, words } of people) {
    const names = shuffled(Object.keys(words).sort(), id);
    for (const way of WAYS) {
      const say = (word: string, take: number, as: Way): Utterance | null => {
        const source = readWav(join(root, word, words[word]![take]!));
        const samples = new Float32Array(16_000);
        samples.set(source.subarray(0, 16_000));
        if (as === "backwards") samples.reverse();
        if (as === "noisy") {
          const noise = noises[(id.charCodeAt(0) + take + word.length) % noises.length]!;
          const from = (id.charCodeAt(1) * 9973 * (take + 1)) % (noise.length - samples.length);
          let own = 0;
          let other = 0;
          for (let i = 0; i < samples.length; i += 1) { own += samples[i]! ** 2; other += noise[from + i]! ** 2; }
          const gain = Math.sqrt(own / (other + 1e-9)) * 10 ** (-10 / 20);
          for (let i = 0; i < samples.length; i += 1) samples[i] = samples[i]! + gain * noise[from + i]!;
        }
        return cutUtterance(melFrames(samples));
      };
      const taught = names.slice(0, TAUGHT).map((word) => [0, 1, 2].map((take) => {
        const example = say(word, take, way === "noisy" ? "clean" : way);
        return example === null ? null : examplePrint(example, ear);
      }));
      names.forEach((word, index) => {
        for (const take of [3, 4]) {
          const said = say(word, take, way);
          const attempt = said === null ? null : soundPrint(said, ear);
          for (const shots of [1, 3]) {
            const distance = taught.map((takes) => Math.min(...takes.slice(0, shots).map((e) => (e === null || attempt === null ? Number.POSITIVE_INFINITY : soundDistance(attempt, e)))));
            const guesses = decide(distance.map((sound, i) => ({ wordId: String(i), sound })));
            const order = guesses.map((guess) => Number(guess.wordId));
            rows.push({ way, shots, truth: index < TAUGHT ? index : -1, order: order.slice(0, 3), chance: guesses[0]!.chance, distance });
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
      const right = (row: Row): boolean => row.order[0] === row.truth;
      console.log([
        `${way}, ${shots} example${shots > 1 ? "s" : ""}`.padEnd(24),
        `right first ${share(known, right)}`, `in the three shown ${share(known, (row) => row.order.includes(row.truth))}`,
        `offered: right ${share(known, (row) => right(row) && row.chance >= OFFER_FROM)}, wrong ${share(known, (row) => !right(row) && row.chance >= OFFER_FROM)}, untaught word offered ${share(unknown, (row) => row.chance >= OFFER_FROM)}`,
        `at 5% untaught: right ${share(known, (row) => right(row) && row.chance > limit5)}`,
        `(${known.length}/${unknown.length})`,
      ].join(" | "));
    }
  }
  const dump = process.argv[5];
  if (dump !== undefined) writeFileSync(dump, JSON.stringify(rows));
}
