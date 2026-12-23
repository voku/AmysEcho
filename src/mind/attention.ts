/**
 * When is an attempt over, and what belongs to it? She may speak, sign, or
 * do both, and the two rarely start or stop together. So something is
 * compared when it came from at least one of them, neither is still going on,
 * and a short moment has passed in which the other could have begun. When
 * others go on talking there is no such moment; then the clock decides.
 *
 * If nothing of it is known, that is not yet the answer: often it was only
 * the question, "Was möchtest du?", and hers comes now. Echo listens on for a
 * few seconds and compares everything again. "Amy? ... Was möchtest du?" are
 * two; so the time begins anew after each, but not for ever.
 *
 * Of what was heard everything is kept: somebody answers her, or asks before
 * she speaks. Which of the pieces is her word is decided by comparing them.
 * Of movements that come together only the longest is kept, the others were a
 * hand in the way; but one that comes later does not push out her sign.
 */
import { OFFER_FROM } from "./decide.ts";

export const GRACE_MS = 600;
/** So long after the first word was finished nobody waits for silence any more. */
export const LONGEST_WAIT_MS = 2500;
/** A hand that is still moving gets this long. */
export const LONGEST_SIGN_WAIT_MS = 5000;
/** When nothing was known, so long Echo listens on before it says so. */
export const SECOND_CHANCE_MS = 3000;
/** But so long after the first comparison there is an answer, also while others go on talking. */
export const LAST_CHANCE_MS = 6000;

export interface Piece<T> { readonly what: T; /** How long it was, and when it was over. */ readonly ms: number; readonly end: number }

/** Shorter than this is a cough or a knock, as long as there is something else. */
export const COUGH_MS = 200;

/**
 * Which reading of what was heard is her word? The one that is most like
 * something she taught Echo; when none is, the first whole piece that is
 * longer than a cough. `ms` are the lengths of the pieces; a reading that is
 * all of a piece names it.
 */
export function hers(ms: readonly number[], readings: readonly { readonly piece?: number; readonly chance: number }[]): number {
  const longest = ms.indexOf(Math.max(...ms));
  const first = ms.findIndex((one) => one >= COUGH_MS);
  let best = Math.max(0, readings.findIndex((reading) => reading.piece === (first < 0 ? longest : first)));
  let highest = Math.max(OFFER_FROM, readings[best]?.chance ?? 0);
  readings.forEach(({ chance }, i) => { if (chance > highest) { highest = chance; best = i; } });
  return best;
}

export interface Together<Sound, Sign> { readonly sounds: readonly Piece<Sound>[]; readonly signs: readonly Piece<Sign>[] }

export class Attention<Sound, Sign> {
  #sounds: Piece<Sound>[] = [];
  #signs: Piece<Sign>[] = [];
  /** So many of the signs were compared before. */
  #compared = 0;
  /** When the first thing came that was not compared yet. */
  #since: number | null = null;
  #last = 0;
  /** When nothing new comes, "nothing known" is the answer from then on; null before the first comparison. */
  #until: number | null = null;
  /** And whatever comes, from then on. */
  #latest = 0;

  reset(): void { this.#sounds = []; this.#signs = []; this.#compared = 0; this.#since = null; this.#until = null; }

  #came(at: number): void {
    this.#since ??= at;
    this.#last = at;
  }

  heard(piece: Piece<Sound>, at: number): void {
    this.#came(at);
    this.#sounds.push(piece);
  }

  saw(piece: Piece<Sign>, at: number): void {
    this.#came(at);
    const other = this.#signs[this.#compared];
    if (other === undefined || piece.ms >= other.ms) this.#signs[this.#compared] = piece;
  }

  #isTime(at: number, busy: { readonly sound: boolean; readonly sign: boolean }): boolean {
    const going = busy.sound || busy.sign;
    if (this.#since === null) return this.#until !== null && at >= this.#until + (going ? LONGEST_SIGN_WAIT_MS : 0);
    return (!going && at - this.#last >= GRACE_MS) || at - this.#since >= (busy.sign ? LONGEST_SIGN_WAIT_MS : LONGEST_WAIT_MS);
  }

  /**
   * The answer to the attempt, once there is one; then it starts anew.
   * `compare` returns null when nothing is known, except the `last` time.
   * `running` hands over a sound that is still going on when time is up.
   * Comparing may take a while; `clock` tells when it was done.
   */
  answer<Answer>(at: number, busy: { readonly sound: boolean; readonly sign: boolean }, compare: (attempt: Together<Sound, Sign>, last: boolean) => Answer | null, running: () => Piece<Sound> | null = () => null, clock: () => number = () => at): Answer | null {
    if (!this.#isTime(at, busy)) return null;
    const last = this.#until !== null && at >= (this.#since === null ? this.#until : this.#latest);
    const more = last && busy.sound ? running() : null;
    if (more !== null) this.#sounds.push(more);
    const answer = compare({ sounds: this.#sounds, signs: this.#signs }, last);
    if (answer !== null || last) this.reset();
    else {
      this.#since = null;
      this.#compared = this.#signs.length;
      const now = clock();
      if (this.#until === null) this.#latest = now + LAST_CHANCE_MS;
      this.#until = Math.min(now + SECOND_CHANCE_MS, this.#latest);
    }
    return answer;
  }
}
