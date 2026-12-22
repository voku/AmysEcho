/** Everything Echo has been taught, ready to be compared with a new attempt. Runs in a worker; knows nothing of screens or storage. */
import type { SignTrace, SoundTrace } from "../data/types.ts";
import type { Ear } from "../ear/net.ts";
import { examplePrint, pack, soundDistance, soundPrint, unpack, type SoundPrint } from "../ear/print.ts";
import type { HandNet } from "../eye/hand-net.ts";
import { asAttempt, shownPrint, signDistance, signPrint, type SignPrint } from "../eye/print.ts";
import { hers } from "./attention.ts";
import { decide, OFFER_FROM, verdict, type Candidate, type Verdict } from "./decide.ts";

/** Changes when cached voices cannot be compared with new ones any more. */
export const EAR_VERSION = "speech-embedding-2";

export interface Taught { readonly id: string; readonly wordId: string; readonly sound?: SoundTrace; readonly sign?: SignTrace; /** What the ear made of it earlier. */ readonly voice?: Float32Array }
/** What one of the family's examples would be taken for if it came as a new attempt: a word, or null for none of them. */
export interface Fit { readonly id: string; readonly like: string | null }
/** More readings of what was heard are not compared: she waits for the answer. */
const MOST_READINGS = 6;

/** One piece of what was heard, and everything it could be read as; the whole piece comes first. */
export interface HeardPiece { readonly what: readonly SoundTrace[]; readonly ms: number }
interface Known { readonly wordId: string; readonly sound: SoundPrint | null; readonly sign: SignPrint | null }

export class Mind {
  readonly #known = new Map<string, Known>();
  readonly #ear: Ear;
  readonly #hand: HandNet;

  constructor(ear: Ear, hand: HandNet) { this.#ear = ear; this.#hand = hand; }

  get size(): number { return this.#known.size; }

  /** Returns what the ear made of the example, to be cached, when it had to listen: that is the slow part. */
  learn(taught: Taught): Float32Array | null {
    const sound = taught.sound === undefined ? null : examplePrint(unpack(taught.sound), this.#ear, taught.voice);
    const sign = taught.sign === undefined ? null : shownPrint(taught.sign, this.#hand);
    this.#known.set(taught.id, { wordId: taught.wordId, sound, sign });
    return sound === null || sound.voice === taught.voice ? null : sound.voice;
  }

  forget(id: string): void { this.#known.delete(id); }
  clear(): void { this.#known.clear(); }

  /** How far the attempt is from the nearest example of every word. */
  candidates(attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace }): Candidate[] {
    return this.#nearest(attempt.sound === undefined ? null : soundPrint(unpack(attempt.sound), this.#ear), attempt.sign === undefined ? null : signPrint(attempt.sign, this.#hand));
  }

  #nearest(sound: SoundPrint | null, sign: SignPrint | null, without = ""): Candidate[] {
    const nearest = new Map<string, { sound: number; sign: number }>();
    for (const [id, one] of this.#known) {
      if (id === without) continue;
      const best = nearest.get(one.wordId) ?? { sound: Infinity, sign: Infinity };
      if (sound !== null && one.sound !== null) best.sound = Math.min(best.sound, soundDistance(sound, one.sound));
      if (sign !== null && one.sign !== null) best.sign = Math.min(best.sign, signDistance(sign, one.sign));
      nearest.set(one.wordId, best);
    }
    return [...nearest].map(([wordId, best]) => ({ wordId, ...(best.sound === Infinity ? {} : { sound: best.sound }), ...(best.sign === Infinity ? {} : { sign: best.sign }) }));
  }

  /**
   * Do the examples of a word fit each other, or another word? Each one is
   * left out in turn and compared like a new attempt. An example that has
   * nothing of its own word to be compared with is not judged.
   */
  review(wordId: string): Fit[] {
    return [...this.#known].filter(([, one]) => one.wordId === wordId).flatMap(([id, one]) => {
      const candidates = this.#nearest(one.sound, one.sign === null ? null : asAttempt(one.sign), id);
      const own = candidates.find((candidate) => candidate.wordId === wordId);
      if (own === undefined || (own.sound === undefined && own.sign === undefined)) return [];
      const first = decide(candidates)[0]!;
      return [{ id, like: first.chance >= OFFER_FROM ? first.wordId : null }];
    });
  }

  compare(attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace }): Verdict { return verdict(this.candidates(attempt)); }

  /**
   * Compares everything that was heard, and answers for the sound that was
   * most likely hers. While `wordId` is taught, being like that word counts.
   */
  choose(heard: readonly HeardPiece[], sign?: SignTrace, wordId?: string): { readonly sound?: SoundTrace; /** The piece it is from, when it is all of it. */ readonly piece?: number; readonly verdict: Verdict } {
    const shown = sign === undefined ? null : signPrint(sign, this.#hand);
    if (heard.length === 0) return { verdict: verdict(this.#nearest(null, shown)) };
    const readings = heard.flatMap(({ what }, piece) => what.map((sound, i) => ({ sound, ...(i === 0 ? { piece } : {}) }))).slice(0, MOST_READINGS)
      .map((reading) => ({ ...reading, candidates: this.#nearest(soundPrint(unpack(reading.sound), this.#ear), shown) }));
    const chances = readings.map(({ candidates }) => {
      const guesses = decide(candidates);
      return (wordId === undefined ? guesses[0] : guesses.find((guess) => guess.wordId === wordId))?.chance ?? 0;
    });
    const { candidates, ...chosen } = readings[hers(heard.map((one) => one.ms), readings.map((reading, i) => ({ ...reading, chance: chances[i]! })))]!;
    return { ...chosen, verdict: verdict(candidates) };
  }
}

export { pack };
