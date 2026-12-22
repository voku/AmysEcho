/**
 * When is an attempt over? She may speak, sign, or do both, and the two
 * rarely start or stop together. An attempt is complete when something came
 * from at least one of them, neither is still going on, and a short moment
 * has passed in which the other could have begun.
 */
export const GRACE_MS = 600;

export interface Piece<T> { readonly what: T; /** How long it is; of two, the longer one is the word and the other a noise beside it. */ readonly ms: number }

export class Attention<Sound, Sign> {
  #sound: Piece<Sound> | null = null;
  #sign: Piece<Sign> | null = null;
  #last = 0;

  reset(): void { this.#sound = null; this.#sign = null; }

  heard(piece: Piece<Sound>, at: number): void {
    if (this.#sound === null || piece.ms >= this.#sound.ms) this.#sound = piece;
    this.#last = at;
  }

  saw(piece: Piece<Sign>, at: number): void {
    if (this.#sign === null || piece.ms >= this.#sign.ms) this.#sign = piece;
    this.#last = at;
  }

  /** The attempt, once it is complete; it starts anew afterwards. */
  complete(at: number, busy: { readonly sound: boolean; readonly sign: boolean }): { readonly sound?: Sound; readonly sign?: Sign } | null {
    if (this.#sound === null && this.#sign === null) return null;
    if (busy.sound || busy.sign || at - this.#last < GRACE_MS) return null;
    const attempt = { ...(this.#sound === null ? {} : { sound: this.#sound.what }), ...(this.#sign === null ? {} : { sign: this.#sign.what }) };
    this.reset();
    return attempt;
  }
}
