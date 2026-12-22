/** Everything Echo has been taught, ready to be compared with a new attempt. Runs in a worker; knows nothing of screens or storage. */
import type { SignTrace, SoundTrace } from "../data/types.ts";
import type { Ear } from "../ear/net.ts";
import { examplePrint, pack, soundDistance, soundPrint, unpack, type SoundPrint } from "../ear/print.ts";
import type { HandNet } from "../eye/hand-net.ts";
import { shownPrint, signDistance, signPrint, type SignPrint } from "../eye/print.ts";
import { verdict, type Candidate, type Verdict } from "./decide.ts";

/** Changes when cached voices cannot be compared with new ones any more. */
export const EAR_VERSION = "speech-embedding-2";

export interface Taught { readonly id: string; readonly wordId: string; readonly sound?: SoundTrace; readonly sign?: SignTrace; /** What the ear made of it earlier. */ readonly voice?: Float32Array }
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
    const sound = attempt.sound === undefined ? null : soundPrint(unpack(attempt.sound), this.#ear);
    const sign = attempt.sign === undefined ? null : signPrint(attempt.sign, this.#hand);
    const nearest = new Map<string, { sound: number; sign: number }>();
    for (const one of this.#known.values()) {
      const best = nearest.get(one.wordId) ?? { sound: Infinity, sign: Infinity };
      if (sound !== null && one.sound !== null) best.sound = Math.min(best.sound, soundDistance(sound, one.sound));
      if (sign !== null && one.sign !== null) best.sign = Math.min(best.sign, signDistance(sign, one.sign));
      nearest.set(one.wordId, best);
    }
    return [...nearest].map(([wordId, best]) => ({ wordId, ...(best.sound === Infinity ? {} : { sound: best.sound }), ...(best.sign === Infinity ? {} : { sign: best.sign }) }));
  }

  compare(attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace }): Verdict { return verdict(this.candidates(attempt)); }
}

export { pack };
