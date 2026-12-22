/**
 * Cuts utterances out of the running microphone: from the first sound that
 * stands out from the room to the first long enough silence after it. The
 * same cut is used when a word is taught and when it is recognised, so both
 * are comparable.
 */
import { BANDS, FRAME_MS, HOP, WINDOW, melFrames } from "./mel.ts";
import { cutUtterance, loudness, SHORTEST_SOUND_FRAMES, type Utterance } from "./print.ts";

/** This much louder than the room (one unit is 8.7 dB) for most of 80 ms starts an utterance. */
const STARTS_ABOVE = 0.8;
/** Quieter than this share between room and loudest moment counts as silence. */
const STILL_SOUND = 0.25;
/** Silence that ends an utterance. Long, because syllables may come one by one. */
export const SILENCE_MS = 700;
export const LONGEST_SOUND_MS = 4500;
const LEAD_MS = 400;
/** The room is what the quietest tenth of the last seconds sounds like. */
const ROOM_FRAMES = 300;
/** Only zeros: a microphone that is not running yet. No room is that quiet. */
const NOTHING = Math.log(0.001) + 0.01;
/** The first frames of a microphone are half empty and do not count; then this many tell what the room sounds like. */
const FADES_IN = 6;
const SETTLES = 24;

export interface CutterState { readonly speaking: boolean; /** 0 (room) to 1 (loud), for the picture on screen. */ readonly level: number }

export class SoundCutter {
  #samples: Float32Array = new Float32Array(0);
  /** Newest frames, `BANDS` values each. */
  #frames: Float32Array[] = [];
  #levels: number[] = [];
  #startedAt = -1;
  #peak = 0;
  #room = 0;
  #quietFor = 0;
  #running = 0;

  get speaking(): boolean { return this.#startedAt >= 0; }

  reset(): void {
    this.#samples = new Float32Array(0);
    this.#frames = [];
    this.#levels = [];
    this.#startedAt = -1;
    this.#quietFor = 0;
    this.#running = 0;
  }

  /** Feeds 16 kHz samples; returns the utterance that ended in this piece, if one did. */
  push(piece: Float32Array): Utterance | null {
    const all = new Float32Array(this.#samples.length + piece.length);
    all.set(this.#samples);
    all.set(piece, this.#samples.length);
    const mel = melFrames(all);
    const count = mel.length / BANDS;
    this.#samples = all.slice(count * HOP);
    const levels = loudness(mel);
    let done: Utterance | null = null;
    for (let t = 0; t < count; t += 1) done = this.#frame(mel.slice(t * BANDS, (t + 1) * BANDS), levels[t]!) ?? done;
    return done;
  }

  /** Ends a running utterance now, without waiting for silence. */
  finish(): Utterance | null {
    return this.speaking ? this.#cut() : null;
  }

  state(): CutterState {
    const now = this.#levels.at(-1) ?? 0;
    return { speaking: this.speaking, level: Math.max(0, Math.min(1, (now - this.#room) / 4.5)) };
  }

  #frame(frame: Float32Array, level: number): Utterance | null {
    if (this.#running < FADES_IN + SETTLES) {
      if (level > NOTHING) this.#running += 1;
      if (this.#running <= FADES_IN) return null;
    }
    this.#frames.push(frame);
    this.#levels.push(level);
    if (!this.speaking) {
      const recent = this.#levels.slice(-ROOM_FRAMES).sort((a, b) => a - b);
      this.#room = recent[Math.floor(recent.length * 0.1)]!;
      const window = this.#levels.slice(-8);
      if (this.#running >= FADES_IN + SETTLES && window.filter((value) => value > this.#room + STARTS_ABOVE).length >= 5) {
        this.#startedAt = this.#levels.length - 8;
        this.#peak = Math.max(...window);
        this.#quietFor = 0;
      } else if (this.#frames.length > ROOM_FRAMES) {
        this.#frames.shift();
        this.#levels.shift();
      }
      return null;
    }
    this.#peak = Math.max(this.#peak, level);
    this.#quietFor = level > this.#room + STILL_SOUND * (this.#peak - this.#room) ? 0 : this.#quietFor + 1;
    const length = this.#levels.length - this.#startedAt;
    if (this.#quietFor * FRAME_MS < SILENCE_MS && length * FRAME_MS < LONGEST_SOUND_MS) return null;
    return this.#cut();
  }

  #cut(): Utterance | null {
    const from = Math.max(0, this.#startedAt - LEAD_MS / FRAME_MS);
    const kept = this.#frames.slice(from);
    const mel = new Float32Array(kept.length * BANDS);
    kept.forEach((frame, t) => mel.set(frame, t * BANDS));
    // The silence after this one is the room before the next one.
    this.#frames = this.#frames.slice(-Math.round(SILENCE_MS / FRAME_MS));
    this.#levels = this.#levels.slice(-this.#frames.length);
    this.#startedAt = -1;
    this.#quietFor = 0;
    const utterance = cutUtterance(mel);
    return utterance !== null && utterance.mel.length / BANDS >= SHORTEST_SOUND_FRAMES + 4 ? utterance : null;
  }
}

/** Samples one mel frame needs beyond its hop; for tests. */
export const WARM_UP = WINDOW - HOP;
