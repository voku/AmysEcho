/**
 * When is an attempt over, and what belongs to it? She may speak, sign, or
 * do both, and the two rarely start or stop together. An attempt is complete
 * when something came from at least one of them, neither is still going on,
 * and a short moment has passed in which the other could have begun. When
 * others go on talking there is no such moment; then it ends by the clock.
 *
 * Of what was heard everything is kept: somebody answers her, or asks before
 * she speaks. Which of the pieces is her word is decided by comparing them.
 */
import { OFFER_FROM } from "./decide.ts";

export const GRACE_MS = 600;
/** So long after the first word was finished nobody waits for silence any more. */
export const LONGEST_WAIT_MS = 2500;
/** A hand that is still moving gets this long. */
export const LONGEST_SIGN_WAIT_MS = 5000;

export interface Piece<T> { readonly what: T; readonly ms: number }

/** Shorter than this is a cough or a knock, as long as there is something else. */
const COUGH_MS = 200;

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

export class Attention<Sound, Sign> {
  #sounds: Piece<Sound>[] = [];
  #sign: Piece<Sign> | null = null;
  #first = 0;
  #last = 0;

  reset(): void { this.#sounds = []; this.#sign = null; }

  #came(at: number): void {
    if (this.#sounds.length === 0 && this.#sign === null) this.#first = at;
    this.#last = at;
  }

  heard(piece: Piece<Sound>, at: number): void {
    this.#came(at);
    this.#sounds.push(piece);
  }

  /** Of two movements the longer one is the sign, and the other a hand that was in the way. */
  saw(piece: Piece<Sign>, at: number): void {
    this.#came(at);
    if (this.#sign === null || piece.ms >= this.#sign.ms) this.#sign = piece;
  }

  /** The attempt, once it is complete; it starts anew afterwards. */
  complete(at: number, busy: { readonly sound: boolean; readonly sign: boolean }): { readonly sounds: readonly Piece<Sound>[]; readonly sign?: Sign } | null {
    if (this.#sounds.length === 0 && this.#sign === null) return null;
    const rests = !busy.sound && !busy.sign && at - this.#last >= GRACE_MS;
    const waited = at - this.#first >= (busy.sign ? LONGEST_SIGN_WAIT_MS : LONGEST_WAIT_MS);
    if (!rests && !waited) return null;
    const attempt = { sounds: this.#sounds, ...(this.#sign === null ? {} : { sign: this.#sign.what }) };
    this.reset();
    return attempt;
  }
}
