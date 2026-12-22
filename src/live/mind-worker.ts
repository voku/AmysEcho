/** Listens, watches and compares off the main thread. Samples and hand positions come in; only finished attempts and small states go out. */
import type { SignTrace, SoundTrace } from "../data/types.ts";
import { SoundCutter, SILENCE_MS } from "../ear/cutter.ts";
import { FRAME_MS, BANDS, SAMPLE_RATE } from "../ear/mel.ts";
import { Ear } from "../ear/net.ts";
import { Resampler } from "../ear/resample.ts";
import { wav } from "../ear/wav.ts";
import { SignCutter } from "../eye/cutter.ts";
import { HandNet } from "../eye/hand-net.ts";
import { HandFollower, type Seen } from "../eye/hands.ts";
import { toTrace } from "../eye/trace.ts";
import { Attention } from "../mind/attention.ts";
import type { Verdict } from "../mind/decide.ts";
import { readings } from "../ear/print.ts";
import { Mind, pack, type Fit, type Taught } from "../mind/mind.ts";

export interface Attempt { readonly sound?: SoundTrace; readonly sign?: SignTrace; readonly voice?: Blob }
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
  | { readonly type: "attempt"; readonly turn: number; readonly attempt: Attempt; readonly verdict: Verdict };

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
const attention = new Attention<{ readonly traces: readonly SoundTrace[]; readonly voice?: Blob }, SignTrace>();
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
  if (toReview.length === 0 || mind === null || turn >= 0) return;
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
  if (utterance === null) return;
  const ms = (utterance.mel.length / BANDS) * FRAME_MS;
  const perMs = SAMPLE_RATE / 1000;
  const until = recent.length - (SILENCE_MS - 200) * perMs;
  const voice = keepVoice ? wav(recent.slice(Math.max(0, Math.round(until - (ms + 400) * perMs)), Math.max(0, Math.round(until))), SAMPLE_RATE) : undefined;
  attention.heard({ what: { traces: readings(utterance).map(pack), ...(voice === undefined ? {} : { voice }) }, ms }, performance.now());
}

function see(seen: Seen): void {
  lookedAt = performance.now();
  const look = follower.look(seen);
  hands = (look.left === null ? 0 : 1) + (look.right === null ? 0 : 1);
  const sign = signs.push(look);
  if (sign !== null) attention.saw({ what: toTrace(sign), ms: sign.at(-1)!.at - sign[0]!.at }, performance.now());
}

function consider(): void {
  if (signs.moving && performance.now() - lookedAt > BLIND_MS) {
    const sign = signs.finish();
    hands = 0;
    if (sign !== null) attention.saw({ what: toTrace(sign), ms: sign.at(-1)!.at - sign[0]!.at }, performance.now());
  }
  scope.postMessage({ type: "feel", feel: { hearing: sounds.speaking, level, hands, moving: signs.moving } });
  const done = attention.complete(performance.now(), { sound: sounds.speaking, sign: signs.moving });
  if (done === null || mind === null || watching) return;
  const mine = turn;
  turn = -1;
  scope.postMessage({ type: "comparing", turn: mine });
  while (waiting.length > 0) learnNext();
  const { sound, piece, verdict } = mind.choose(done.sounds.map(({ what, ms }) => ({ what: what.traces, ms })), done.sign, teaching);
  // A sample of her voice is kept only when nobody else is on it.
  const voice = piece === undefined ? undefined : done.sounds[piece]?.what.voice;
  const attempt: Attempt = { ...(sound === undefined ? {} : { sound }), ...(voice === undefined ? {} : { voice }), ...(done.sign === undefined ? {} : { sign: done.sign }) };
  scope.postMessage({ type: "attempt", turn: mine, attempt, verdict });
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
