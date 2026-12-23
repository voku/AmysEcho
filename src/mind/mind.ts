/** Everything Echo has been taught, ready to be compared with a new attempt. Runs in a worker; knows nothing of screens or storage. */
import type { SignTrace, SoundTrace } from "../data/types.ts";
import type { Ear } from "../ear/net.ts";
import { examplePrints, soundDistance, soundPrint, unpack, type SoundPrint } from "../ear/print.ts";
import type { HandNet } from "../eye/hand-net.ts";
import { asAttempt, shownPrint, signDistance, signPrint, type SignPrint } from "../eye/print.ts";
import { COUGH_MS, hers, type Piece } from "./attention.ts";
import { decide, OFFER_FROM, verdict, type Candidate, type Verdict } from "./decide.ts";

/** Changes when cached voices cannot be compared with new ones any more. */
export const EAR_VERSION = "speech-embedding-3";

export interface Taught { readonly id: string; readonly wordId: string; readonly sound?: SoundTrace; readonly sign?: SignTrace; /** What the ear made of it earlier. */ readonly voice?: Float32Array }
/** What one of the family's examples would be taken for if it came as a new attempt: a word, or null for none of them. */
export interface Fit { readonly id: string; readonly like: string | null }
/** Of what was heard only this many readings are compared, the latest ones: she waits for the answer. */
const MOST_READINGS = 8;

/** Half of what was heard is like half of an example more often by chance; so much further apart they count. */
const HALF = 0.5;

/** At most this far apart, two attempts are the same thing said or shown again. Measured: four in five repeats are, and one in 200 other words. */
const AGAIN = 1.75;

/** One piece of what was heard is everything it could be read as; the whole piece comes first. */
export type HeardPiece = Piece<readonly SoundTrace[]>;
interface Known { readonly wordId: string; /** The whole example, and its part before a long pause. */ readonly sounds: readonly SoundPrint[]; readonly sign: SignPrint | null }
export interface Traces {
  readonly sound?: SoundTrace;
  /** The piece of sound it is, when nobody else can be on it. */
  readonly piece?: number;
  readonly sign?: SignTrace;
}
/** What was made of an attempt. */
export interface Choice {
  /** What the verdict is about. */
  readonly attempt: Traces;
  /** If it was something else: what is hers all the same, whatever it meant. */
  readonly other: Traces;
  readonly candidates: readonly Candidate[];
  readonly verdict: Verdict;
}

type Near = ReadonlyMap<string, number>;
const together = (sound: Near, sign: Near): Candidate[] => [...sound].map(([wordId, near]) => {
  const shown = sign.get(wordId) ?? Infinity;
  return { wordId, ...(near === Infinity ? {} : { sound: near }), ...(shown === Infinity ? {} : { sign: shown }) };
});
/** For so many ms both were going on. */
const overlap = (a: Piece<unknown>, b: Piece<unknown>): number => Math.min(a.end, b.end) - Math.max(a.end - a.ms, b.end - b.ms);

/** In daily life what stands before a pause may be a question, so it does not count by itself. */
const allOf = ({ v, mel, background }: SoundTrace): SoundTrace => ({ v, mel, background });

export class Mind {
  readonly #known = new Map<string, Known>();
  readonly #ear: Ear;
  readonly #hand: HandNet;
  /** An attempt may be compared twice. */
  readonly #heard = new WeakMap<SoundTrace, SoundPrint>();
  readonly #seen = new WeakMap<SignTrace, SignPrint>();

  constructor(ear: Ear, hand: HandNet) { this.#ear = ear; this.#hand = hand; }

  get size(): number { return this.#known.size; }

  /** Returns what the ear made of the example, to be cached, when it had to listen: that is the slow part. */
  learn(taught: Taught): Float32Array | null {
    const sound = taught.sound === undefined ? null : examplePrints(taught.sound, this.#ear, taught.voice);
    const sign = taught.sign === undefined ? null : shownPrint(taught.sign, this.#hand);
    this.#known.set(taught.id, { wordId: taught.wordId, sounds: sound?.prints ?? [], sign });
    return sound === null || sound.voice === taught.voice ? null : sound.voice;
  }

  #soundOf(trace: SoundTrace): SoundPrint {
    const print = this.#heard.get(trace) ?? soundPrint(unpack(trace), this.#ear);
    this.#heard.set(trace, print);
    return print;
  }

  #signOf(trace: SignTrace): SignPrint {
    const print = this.#seen.get(trace) ?? signPrint(trace, this.#hand);
    this.#seen.set(trace, print);
    return print;
  }

  forget(id: string): void { this.#known.delete(id); }
  clear(): void { this.#known.clear(); }

  /** For every word how far its nearest example is; Infinity when there is nothing to compare. */
  #nearest(distance: (one: Known) => number, without = ""): Near {
    const nearest = new Map<string, number>();
    for (const [id, one] of this.#known) if (id !== without) nearest.set(one.wordId, Math.min(nearest.get(one.wordId) ?? Infinity, distance(one)));
    return nearest;
  }

  #nearSounds(prints: readonly SoundPrint[], half = 0, without?: string): Near {
    return this.#nearest((one) => Math.min(...prints.flatMap((print) => one.sounds.map((known, part) => soundDistance(print, known) + (part > 0 ? half : 0)))), without);
  }

  #nearSigns(print: SignPrint | null, without?: string): Near {
    return this.#nearest((one) => (print === null || one.sign === null ? Infinity : signDistance(print, one.sign)), without);
  }

  /** How far the attempt is from the nearest example of every word. */
  candidates({ sound, sign }: Traces): Candidate[] {
    return together(this.#nearSounds(sound === undefined ? [] : [this.#soundOf(sound)]), this.#nearSigns(sign === undefined ? null : this.#signOf(sign)));
  }

  /**
   * Do the examples of a word fit each other, or another word? Each one is
   * left out in turn and compared like a new attempt. An example that has
   * nothing of its own word to be compared with is not judged.
   */
  review(wordId: string): Fit[] {
    return [...this.#known].filter(([, one]) => one.wordId === wordId).flatMap(([id, one]) => {
      const candidates = together(this.#nearSounds(one.sounds, 0, id), this.#nearSigns(one.sign === null ? null : asAttempt(one.sign), id));
      const own = candidates.find((candidate) => candidate.wordId === wordId);
      if (own === undefined || (own.sound === undefined && own.sign === undefined)) return [];
      const first = decide(candidates)[0]!;
      return [{ id, like: first.chance >= OFFER_FROM ? first.wordId : null }];
    });
  }

  compare(attempt: Traces): Verdict { return verdict(this.candidates(attempt)); }

  /**
   * Compares everything that was heard and seen, and answers for the sound
   * and the sign that were most likely hers. While `wordId` is taught, being
   * like that word counts.
   */
  choose(sounds: readonly HeardPiece[], signs: readonly Piece<SignTrace>[] = [], wordId?: string): Choice {
    const shown = signs.length === 0 ? [this.#nearSigns(null)] : signs.map(({ what }) => this.#nearSigns(this.#signOf(what)));
    const best = (sound: Near): { readonly chance: number; readonly candidates: readonly Candidate[]; readonly sign?: SignTrace } => shown
      .map((near, i) => {
        const candidates = together(sound, near);
        const guesses = decide(candidates);
        const chance = (wordId === undefined ? guesses[0] : guesses.find((guess) => guess.wordId === wordId))?.chance ?? 0;
        return { chance, candidates, ...(signs[i] === undefined ? {} : { sign: signs[i].what }) };
      })
      .reduce((a, b) => (b.chance > a.chance ? b : a));

    // The oldest pieces are left out when there are too many.
    let first = 0;
    for (let count = sounds.reduce((sum, { what }) => sum + what.length, 0); count > MOST_READINGS && first < sounds.length - 1; first += 1) count -= sounds[first]!.what.length;
    const recent = sounds.slice(first);
    const readings = recent.flatMap(({ what }, from) => what.map((sound, part) => ({ sound, from, part, ...(part === 0 ? { piece: from } : {}), ...best(this.#nearSounds([this.#soundOf(sound)], part > 0 ? HALF : 0)) })));
    const heard = readings.length === 0 ? undefined : readings[hers(recent.map((one) => one.ms), readings)]!;
    const { candidates, sign } = heard ?? best(this.#nearSounds([]));
    return {
      attempt: { ...(heard === undefined ? {} : this.#kept(recent[heard.from]!, heard.part, first + heard.from, wordId !== undefined)), ...(sign === undefined ? {} : { sign }) },
      other: this.#surely(sounds, signs), candidates, verdict: verdict(candidates),
    };
  }

  /** A taught example is kept whole when it may already have been over at the pause, with a mark there. */
  #kept({ what }: HeardPiece, part: number, piece: number, taught: boolean): Traces {
    if (taught && part === 1 && what[0]!.pausesAt !== undefined) return { sound: what[0]! };
    return { sound: taught ? what[part]! : allOf(what[part]!), ...(what.length === 1 ? { piece } : {}) };
  }

  /**
   * What the next tile can teach when Echo did not know it. One of the sounds
   * may be somebody's question, and that must not become an example of her
   * word. So a sound is kept only when there was no other than its like, no
   * pause in it that could be the one between two people, and when she also
   * signed, only if it came with the sign: "Show me!" comes before.
   */
  #surely(sounds: readonly HeardPiece[], signs: readonly Piece<SignTrace>[]): Traces {
    const long = sounds.filter(({ ms }) => ms >= COUGH_MS || sounds.length === 1);
    const [sound, sign] = [long[0], signs[0]];
    const alone = sound !== undefined && long.every(({ what }) => what.length === 1)
      && long.slice(1).every(({ what }) => soundDistance(this.#soundOf(sound.what[0]!), this.#soundOf(what[0]!)) <= AGAIN)
      && (sign === undefined || signs.some((one) => overlap(sound, one) >= sound.ms / 2));
    return {
      ...(alone ? { sound: allOf(sound.what[0]!), piece: sounds.indexOf(sound) } : {}),
      ...(sign !== undefined && signs.slice(1).every(({ what }) => signDistance(this.#signOf(sign.what), this.#signOf(what)) <= AGAIN) ? { sign: sign.what } : {}),
    };
  }
}
