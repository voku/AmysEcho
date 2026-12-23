/** Listens, watches and compares off the main thread. Samples and hand positions come in; only finished attempts and small states go out. */
import type { SignTrace, SoundTrace } from "../data/types.ts";
import { SoundCutter, SILENCE_MS } from "../ear/cutter.ts";
import { FRAME_MS, BANDS, SAMPLE_RATE } from "../ear/mel.ts";
import { Ear } from "../ear/net.ts";
import { Resampler } from "../ear/resample.ts";
import { wav } from "../ear/wav.ts";
import { SignCutter, STILL_MS } from "../eye/cutter.ts";
import { HandNet } from "../eye/hand-net.ts";
import { HandFollower, type Seen } from "../eye/hands.ts";
import { toTrace, type Look } from "../eye/trace.ts";
import { Attention, type Piece } from "../mind/attention.ts";
import type { Verdict } from "../mind/decide.ts";
import { pack, readings, type Utterance } from "../ear/print.ts";
import { Mind, type Fit, type Taught, type Traces } from "../mind/mind.ts";

export interface Attempt { readonly sound?: SoundTrace; readonly sign?: SignTrace; readonly voice?: Blob }
export interface Answer {
  readonly attempt: Attempt;
  /** What can be learnt from when it was none of the offered words. */
  readonly other: Attempt;
  readonly verdict: Verdict;
}
export interface Feel { readonly hearing: boolean; readonly level: number; readonly hands: number; readonly moving: boolean }

export type MindRequest =
  | { readonly type: "open"; /** Folder with the networks. */ readonly models: string }
  | { readonly type: "learn"; readonly examples: readonly Taught[] }
  | { readonly type: "forget"; readonly ids: readonly string[] }
  | { readonly type: "clear" }
  | { readonly type: "begin"; readonly turn: number; readonly rate: number; readonly keepVoice: boolean; /** The word that is being taught. */ readonly wordId?: string; /** Only show what is heard and seen. */ readonly watch?: boolean }
  | { readonly type: "sound"; readonly samples: Float32Array }
  | { readonly type: "seen"; readonly seen: Seen }
  | { readonly type: "pause" }
  /** Which examples of these words do not fit? Answered one by one, and dropped when somebody starts to speak. */
  | { readonly type: "review"; readonly wordIds: readonly string[] }
  | { readonly type: "end" };
export type MindReply =
  | { readonly type: "ready" }
  | { readonly type: "failed"; readonly message: string }
  | { readonly type: "voice"; readonly id: string; readonly voice: Float32Array }
  | { readonly type: "review"; readonly wordId: string; readonly fits: readonly Fit[] }
  | { readonly type: "feel"; readonly feel: Feel }
  | { readonly type: "comparing"; readonly turn: number }
  /** There are examples to listen to first; the next "feel" says that it is done. */
  | { readonly type: "behind"; readonly turn: number }
  | { readonly type: "attempt"; readonly turn: number } & Answer;

const scope = self as unknown as { postMessage(reply: MindReply): void; onmessage: ((event: MessageEvent<MindRequest>) => void) | null };
const VOICE_SECONDS = 7;

let mind: Mind | null = null;
/** Examples that were not listened to yet: that takes a moment each, so it happens between other things. */
let waiting: Taught[] = [];
let toReview: string[] = [];
let turn = -1;
let keepVoice = false;
let teaching: string | undefined;
let watching = false;
let resampler: Resampler | null = null;
const sounds = new SoundCutter();
const signs = new SignCutter();
const follower = new HandFollower();
interface Heard { readonly traces: readonly SoundTrace[]; readonly voice?: Blob }
const attention = new Attention<Heard, SignTrace>();
let recent = new Float32Array(0);
let hands = 0;
/** When the last picture arrived. */
let lookedAt = 0;
/** No picture for this long while a hand moves: there will be none any more. */
const BLIND_MS = 1200;
let level = 0;

function learnNext(): void {
  const next = waiting.shift();
  if (next === undefined || mind === null) return;
  try {
    const voice = mind.learn(next);
    if (voice !== null) scope.postMessage({ type: "voice", id: next.id, voice });
  } catch (error) {
    // One example that cannot be read must not cost her all the others.
    console.warn("Example left out:", error);
  }
  if (waiting.length > 0) setTimeout(learnNext, 0);
}

function reviewNext(): void {
  // Dropped, not kept: a list that nobody works on would keep every later one from starting.
  if (turn >= 0) toReview = [];
  if (toReview.length === 0 || mind === null) return;
  if (waiting.length === 0) {
    const wordId = toReview.shift()!;
    scope.postMessage({ type: "review", wordId, fits: mind.review(wordId) });
  }
  setTimeout(reviewNext, 0);
}

function reset(): void {
  sounds.reset();
  signs.reset();
  follower.reset();
  attention.reset();
  recent = new Float32Array(0);
  hands = 0;
  level = 0;
}

function hear(samples: Float32Array): void {
  const piece = resampler?.push(samples);
  if (piece === undefined || piece.length === 0) return;
  if (keepVoice) {
    const longest = SAMPLE_RATE * VOICE_SECONDS;
    const joined = new Float32Array(Math.min(longest, recent.length + piece.length));
    joined.set(recent.subarray(Math.max(0, recent.length + piece.length - longest)));
    joined.set(piece, joined.length - piece.length);
    recent = joined;
  }
  const utterance = sounds.push(piece);
  level = sounds.state().level;
  if (utterance !== null) attention.heard(cutOut(utterance, SILENCE_MS), performance.now());
}

/** A movement that ended `ago` ms ago. */
function watched(sign: readonly Look[], ago: number): void {
  const now = performance.now();
  attention.saw({ what: toTrace(sign), ms: sign.at(-1)!.at - sign[0]!.at, end: now - ago }, now);
}

/** What is kept of a sound that ended `ago` ms ago. */
function cutOut(utterance: Utterance, ago: number): Piece<Heard> {
  const ms = (utterance.mel.length / BANDS) * FRAME_MS;
  const perMs = SAMPLE_RATE / 1000;
  // A little more than the sound itself, or a soft ending would be missing.
  const until = recent.length - Math.max(0, ago - 200) * perMs;
  const voice = keepVoice ? wav(recent.slice(Math.max(0, Math.round(until - (ms + 400) * perMs)), Math.max(0, Math.round(until))), SAMPLE_RATE) : undefined;
  return { what: { traces: readings(utterance).map(pack), ...(voice === undefined ? {} : { voice }) }, ms, end: performance.now() - ago };
}

function see(seen: Seen): void {
  lookedAt = performance.now();
  const look = follower.look(seen);
  hands = (look.left === null ? 0 : 1) + (look.right === null ? 0 : 1);
  const sign = signs.push(look);
  if (sign !== null) watched(sign, STILL_MS);
}

function consider(): void {
  if (signs.moving && performance.now() - lookedAt > BLIND_MS) {
    const sign = signs.finish();
    hands = 0;
    if (sign !== null) watched(sign, BLIND_MS);
  }
  scope.postMessage({ type: "feel", feel: { hearing: sounds.speaking, level, hands, moving: signs.moving } });
  const known = mind;
  // Nobody asks what was heard while the device is only checked.
  if (watching) attention.reset();
  if (known === null || watching) return;
  const answer = attention.answer(performance.now(), { sound: sounds.speaking, sign: signs.moving }, (attempt, last) => {
    if (last) scope.postMessage({ type: "comparing", turn });
    else if (waiting.length > 0) scope.postMessage({ type: "behind", turn });
    while (waiting.length > 0) learnNext();
    const { verdict, ...found } = known.choose(attempt.sounds.map(({ what, ...piece }) => ({ ...piece, what: what.traces })), attempt.signs, teaching);
    // While a word is taught every take counts. Otherwise there may be more to come.
    if (verdict.kind === "unknown" && teaching === undefined && !last) return null;
    const withVoice = ({ piece, ...traces }: Traces): Attempt => {
      const voice = piece === undefined ? undefined : attempt.sounds[piece]!.what.voice;
      return { ...traces, ...(voice === undefined ? {} : { voice }) };
    };
    return { verdict, attempt: withVoice(found.attempt), other: withVoice(found.other) };
  }, () => { const rest = sounds.finish(); return rest === null ? null : cutOut(rest, 0); }, () => performance.now());
  if (answer === null) return;
  scope.postMessage({ type: "attempt", turn, ...answer });
  turn = -1;
}

async function open(folder: string): Promise<void> {
  const load = async (name: string): Promise<ArrayBuffer> => {
    const response = await fetch(new URL(name, folder));
    if (!response.ok) throw new Error(`${name} answered ${response.status}`);
    return response.arrayBuffer();
  };
  try {
    const [ear, hand] = await Promise.all([load("ear.bin"), load("hand.bin")]);
    mind = new Mind(new Ear(ear), new HandNet(hand));
    scope.postMessage({ type: "ready" });
    if (waiting.length > 0) setTimeout(learnNext, 0);
  } catch (error) {
    scope.postMessage({ type: "failed", message: String((error as Error)?.message ?? error) });
  }
}

scope.onmessage = ({ data }) => {
  switch (data.type) {
    case "open": void open(data.models); break;
    case "learn": {
      const idle = waiting.length === 0;
      waiting.push(...data.examples);
      if (idle && waiting.length > 0) setTimeout(learnNext, 0);
      break;
    }
    case "forget":
      waiting = waiting.filter((one) => !data.ids.includes(one.id));
      for (const id of data.ids) mind?.forget(id);
      break;
    case "clear": waiting = []; mind?.clear(); break;
    case "review": {
      const idle = toReview.length === 0;
      toReview = [...new Set([...toReview, ...data.wordIds])];
      if (idle) setTimeout(reviewNext, 0);
      break;
    }
    case "begin": toReview = []; reset(); turn = data.turn; keepVoice = data.keepVoice; teaching = data.wordId; watching = data.watch === true; resampler = new Resampler(data.rate); break;
    case "sound": if (turn >= 0) { hear(data.samples); consider(); } break;
    case "seen": if (turn >= 0) { see(data.seen); consider(); } break;
    // The device speaks: what the microphone hears now is not hers.
    case "pause": sounds.reset(); break;
    case "end": turn = -1; reset(); break;
  }
};
