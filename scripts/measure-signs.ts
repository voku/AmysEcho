/**
 * How well do the eyes recognise ONE person's own signs from few examples?
 *
 *   node scripts/measure-signs.ts <file of traces> [people, e.g. 0,2,4] [file for all distances]
 *
 * The file holds hand and body positions of people repeating signs, in the
 * form the app stores them: a 32-bit length, a JSON header `{ fps, clips:
 * [[person, sign, frames], ...] }`, then all points as 16-bit numbers. The
 * numbers in docs/recognition.md come from LSA64 (Argentinian Sign Language,
 * adults, five takes per sign); its licence does not allow to pass it on, so
 * it is not in this repository.
 *
 * Everything runs through the code of the app: the clips are played like a
 * camera with 25 pictures a second (hands come up from her side, her lap or a
 * table, tremble a little, sometimes stay up at the end), are cut by `SignCutter`, stored,
 * and compared. "hurried" plays the attempts at another speed and size, tilted,
 * with one hand unseen for a quarter of the time. Half of each person's signs are
 * taught with 1 or 3 takes; the others were never taught and must be refused.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { SignCutter } from "../src/eye/cutter.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { shownPrint, signDistance, signPrint } from "../src/eye/print.ts";
import { fromTrace, POINTS, toTrace, type Look, type Point } from "../src/eye/trace.ts";
import type { SignTrace } from "../src/data/types.ts";
import { decide, OFFER_FROM, SURE_FROM } from "../src/mind/decide.ts";

type Way = "calm" | "hurried" | "other hand";
const WAYS: readonly Way[] = ["calm", "hurried", "other hand"];
const LANES = 4;
interface Clip { readonly person: number; readonly sign: number; readonly trace: SignTrace }
interface Row { readonly way: Way; readonly shots: number; readonly person: number; readonly truth: number; readonly distance: readonly number[] }

function chance(seed: string): () => number {
  let state = [...seed].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) | 0, 7);
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 0) / 2 ** 32;
  };
}
function shuffled<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}

function load(path: string): Clip[] {
  const file = readFileSync(path);
  const size = file.readUInt32LE(0);
  const { fps, clips } = JSON.parse(file.toString("utf8", 4, 4 + size)) as { fps: number; clips: [number, number, number][] };
  let at = file.byteOffset + 4 + size;
  return clips.map(([person, sign, frames]) => {
    const points = new Int16Array(file.buffer.slice(at, at + frames * POINTS * 4));
    at += frames * POINTS * 4;
    return { person, sign, trace: { v: 1, times: Uint16Array.from({ length: frames }, (_, i) => Math.round((i * 1000) / fps)), points } };
  });
}

/** Plays a clip like the camera would see it and returns what the cutter takes for signs. */
function played(clip: SignTrace, way: Way, next: () => number): Look[][] {
  const looks = fromTrace(clip);
  const long = looks.at(-1)!.at;
  const normal = (): number => Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(2 * Math.PI * next());
  const hurried = way === "hurried";
  const pace = hurried ? Math.exp(Math.log(0.6) + next() * Math.log(1.7 / 0.6)) : 1;
  const size = hurried ? 0.75 + 0.45 * next() : 1;
  const tilt = hurried ? normal() * 0.1 : 0;
  const drift = [hurried ? normal() * 0.03 : 0, hurried ? normal() * 0.03 : 0] as const;
  const [gapSide, gapFrom] = [next() < 0.5 ? "left" : "right", next() * 0.75];
  const [up, down, wait] = [350 + 150 * next(), 350 + 150 * next(), next() < 0.5 ? 900 : 0];
  const total = up + long * pace + wait + down;
  const shoulders = looks.find((look) => look.body?.[5] && look.body[6])!.body!;
  const [mx, my] = [(shoulders[5]![0] + shoulders[6]![0]) / 2, (shoulders[5]![1] + shoulders[6]![1]) / 2];
  const width = Math.hypot(shoulders[5]![0] - shoulders[6]![0], shoulders[5]![1] - shoulders[6]![1]);
  // Hands rest beside her, in her lap or on a table, another time somewhere else.
  const [restX, restY] = ([[0.7, 1.7], [0.3, 1.35], [0.45, 1.0]] as const)[Math.floor(next() * 3)]!;
  const smooth = (x: number): number => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
  const cutter = new SignCutter();
  const out: Look[][] = [];
  for (let at = -1000; at < total + 1500; at += 40) {
    const t = at + (next() - 0.5) * 8;
    // How far down the hands are: 1 hanging, 0 signing.
    const sunk = 1 - smooth(t / up) * (1 - smooth((t - up - long * pace - wait) / down));
    const share = Math.min(1, Math.max(0, (t - up) / (long * pace)));
    const look = looks[Math.round(share * (looks.length - 1))]!;
    const unseen = hurried && t > up && share > gapFrom && share < gapFrom + 0.25;
    const shake = (): number => normal() * (hurried ? 0.012 : 0.006) * width;
    const hand = (side: "left" | "right"): Point[] | null => {
      const points = look[side];
      if (points === null || (sunk > 0.95 && restY > 1.2) || (unseen && side === gapSide)) return null;
      const wrist = points[0]!;
      const aim = [mx + (side === "left" ? restX : -restX) * width, my + restY * width] as const;
      const centre = [mx, my + 0.7 * width] as const;
      const moved = [0, 1].map((k) => (centre[k as 0 | 1] + (wrist[k as 0 | 1] - centre[k as 0 | 1]) * size + drift[k as 0 | 1]) * (1 - sunk) + aim[k as 0 | 1] * sunk - wrist[k as 0 | 1]);
      return points.map(([x, y]) => turn([x + moved[0]! + shake(), y + moved[1]! + shake()]));
    };
    const turn = ([x, y]: Point): Point => {
      const [a, b] = [x - mx, y - my];
      const [p, q] = [mx + a * Math.cos(tilt) - b * Math.sin(tilt), my + a * Math.sin(tilt) + b * Math.cos(tilt)];
      return way === "other hand" ? [2 * mx - p, q] : [p, q];
    };
    const body = look.body?.map((point) => (point === null ? null : turn([point[0] + shake() / 2, point[1] + shake() / 2]))) ?? null;
    const [left, right] = [hand("left"), hand("right")];
    const seen: Look = way === "other hand"
      ? { at: t + 2000, left: right, right: left, body: body === null ? null : body.map((_, k) => body[k === 0 ? 0 : k % 2 === 1 ? k + 1 : k - 1]!) }
      : { at: t + 2000, left, right, body };
    const done = cutter.push(seen);
    if (done !== null) out.push(done);
  }
  return out;
}
const longest = (cuts: readonly Look[][]): Look[] | null => cuts.reduce<Look[] | null>((best, one) => (best === null || one.at(-1)!.at - one[0]!.at > best.at(-1)!.at - best[0]!.at ? one : best), null);

interface Done { readonly rows: Row[]; readonly cuts: number[] }
function measure(path: string, people: readonly number[]): Done {
  const model = readFileSync(new URL("../public/models/hand.bin", import.meta.url));
  const net = new HandNet(model.buffer.slice(model.byteOffset, model.byteOffset + model.byteLength));
  const rows: Row[] = [];
  const cuts = [0, 0, 0];
  const clips = load(path);
  for (const person of people) {
    const mine = new Map<number, Clip[]>();
    for (const clip of clips) if (clip.person === person) mine.set(clip.sign, [...(mine.get(clip.sign) ?? []), clip]);
    const next = chance(`person ${person}`);
    const signs = shuffled([...mine.keys()].filter((sign) => mine.get(sign)!.length >= 5), next);
    const taught = signs.slice(0, Math.ceil(signs.length / 2));
    const show = (sign: number, take: number, way: Way): SignTrace | null => {
      const found = played(mine.get(sign)![take]!.trace, way, next);
      cuts[Math.min(2, found.length)]! += 1;
      const best = longest(found);
      return best === null ? null : toTrace(best);
    };
    const examples = taught.map((sign) => [0, 1, 2].map((take) => { const trace = show(sign, take, "calm"); return trace === null ? null : shownPrint(trace, net); }));
    for (const way of WAYS) {
      signs.forEach((sign, truth) => {
        for (const take of [3, 4]) {
          const trace = show(sign, take, way);
          const attempt = trace === null ? null : signPrint(trace, net);
          const all = examples.map((takes) => takes.map((one) => (one === null || attempt === null ? 9 : signDistance(attempt, one))));
          for (const shots of [1, 3]) rows.push({ way, shots, person, truth: truth < taught.length ? truth : -1, distance: all.map((takes) => Math.min(...takes.slice(0, shots))) });
        }
      });
    }
  }
  return { rows, cuts };
}

if (!isMainThread) {
  const { path, people } = workerData as { path: string; people: number[] };
  parentPort!.postMessage(measure(path, people));
} else {
  const [, , path, who, dump] = process.argv;
  if (path === undefined) throw new Error("usage: node scripts/measure-signs.ts <file of traces> [people] [file for all distances]");
  const people = who === undefined ? [...new Set(load(path).map((clip) => clip.person))] : who.split(",").map(Number);
  const done = await Promise.all(Array.from({ length: Math.min(LANES, people.length) }, (_, lane) => new Promise<Done>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { path, people: people.filter((_, i) => i % LANES === lane) } });
    worker.once("message", resolve);
    worker.once("error", reject);
  })));
  const rows = done.flatMap((one) => one.rows);
  const cuts = [0, 1, 2].map((k) => done.reduce((sum, one) => sum + one.cuts[k]!, 0));
  console.log(`${people.length} people; one take was cut into 0 / 1 / more pieces: ${cuts.join(" / ")}`);
  const share = (items: readonly unknown[], yes: number): string => `${((100 * yes) / items.length).toFixed(1)}%`;
  for (const way of WAYS) {
    for (const shots of [1, 3]) {
      const mine = rows.filter((row) => row.way === way && row.shots === shots).map((row) => ({ truth: row.truth, guesses: decide(row.distance.map((sign, i) => ({ wordId: String(i), sign }))) }));
      const known = mine.filter((row) => row.truth >= 0);
      const unknown = mine.filter((row) => row.truth < 0);
      const right = (row: (typeof mine)[number]): boolean => Number(row.guesses[0]!.wordId) === row.truth;
      const limit = unknown.map((row) => row.guesses[0]!.chance).sort((a, b) => b - a)[Math.floor(unknown.length * 0.05)]!;
      console.log([
        `${way}, ${shots} example${shots > 1 ? "s" : ""}`.padEnd(24),
        `right first ${share(known, known.filter(right).length)}`,
        `offered: the right one ${share(known, known.filter((row) => row.guesses.slice(0, 3).some((guess) => Number(guess.wordId) === row.truth && guess.chance >= OFFER_FROM)).length)}, an untaught sign ${share(unknown, unknown.filter((row) => row.guesses[0]!.chance >= OFFER_FROM).length)}`,
        `"sure": right ${share(known, known.filter((row) => right(row) && row.guesses[0]!.chance >= SURE_FROM).length)}, wrong ${share(known, known.filter((row) => !right(row) && row.guesses[0]!.chance >= SURE_FROM).length)}, untaught ${share(unknown, unknown.filter((row) => row.guesses[0]!.chance >= SURE_FROM).length)}`,
        `at 5% untaught: right ${share(known, known.filter((row) => right(row) && row.guesses[0]!.chance > limit).length)}`,
        `(${known.length}/${unknown.length})`,
      ].join(" | "));
    }
  }
  if (dump !== undefined) writeFileSync(dump, JSON.stringify(rows));
}
