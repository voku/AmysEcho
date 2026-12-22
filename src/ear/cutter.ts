/**
 * Cuts utterances out of the running microphone: from the first sound that
 * stands out from the room to the first long enough silence after it. The
 * same cut is used when a word is taught and when it is recognised, so both
 * are comparable.
 */
import { BANDS, FRAME_MS, HOP, WINDOW, melFrames } from "./mel.ts";
import { cutUtterance, roomOf, SHORTEST_SOUND_FRAMES, standsOut, type Utterance } from "./print.ts";

/** Standing out this much (one unit is 8.7 dB) for most of 80 ms starts an utterance. */
const STARTS_ABOVE = 0.8;
/** Below this share of its loudest moment counts as silence. */
const STILL_SOUND = 0.25;
/** Silence that ends an utterance. Long, because syllables may come one by one. */
export const SILENCE_MS = 700;
const SILENCE = Math.round(SILENCE_MS / FRAME_MS);
export const LONGEST_SOUND_MS = 4500;
const LEAD_MS = 400;
/** The room is what the last seconds sounded like while nobody spoke; it is looked at anew every 100 ms. */
const ROOM_FRAMES = 300;
const ROOM_EVERY = 10;
const ROOM_SHARE = 0.3;
/**
 * A tap that is turned on while she speaks does not become silent again.
 * What stays this even for as long as a silence, and is clearly weaker than
 * her voice was, is the new sound of the room.
 */
const EVEN = 0.9;
const WEAKER = 1.2;
/** The first frames of a microphone are half empty and do not count; then this many tell what the room sounds like. */
const FADES_IN = 6;
const SETTLES = 24;
/** Only zeros: a microphone that is not running yet, or one that sends nothing in silence. After half a second it is the second. */
const NOTHING = Math.log(0.001) + 0.01;
const STARTS_WITHIN = 50;

export interface CutterState { readonly speaking: boolean; /** 0 (room) to 1 (loud), for the picture on screen. */ readonly level: number }

export class SoundCutter {
  #samples: Float32Array = new Float32Array(0);
  /** Newest frames, `BANDS` values each, and how much each stands out. */
  #frames: Float32Array[] = [];
  #levels: number[] = [];
  #room: Float32Array | null = null;
  #startedAt = -1;
  #peak = 0;
  #quietFor = 0;
  /** Frames since the start, and those that counted. */
  #count = 0;
  #running = 0;

  get speaking(): boolean { return this.#startedAt >= 0; }

  reset(): void {
    this.#samples = new Float32Array(0);
    this.#frames = [];
    this.#levels = [];
    this.#room = null;
    this.#startedAt = -1;
    this.#quietFor = 0;
    this.#count = 0;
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
    let done: Utterance | null = null;
    for (let t = 0; t < count; t += 1) done = this.#frame(mel.slice(t * BANDS, (t + 1) * BANDS)) ?? done;
    return done;
  }

  /** Ends a running utterance now, without waiting for silence. */
  finish(): Utterance | null {
    return this.speaking ? this.#cut(0) : null;
  }

  state(): CutterState {
    const now = this.#levels.at(-1) ?? 0;
    return { speaking: this.speaking, level: Math.max(0, Math.min(1, now / 4.5)) };
  }

  #frame(frame: Float32Array): Utterance | null {
    this.#count += 1;
    if (this.#running < FADES_IN + SETTLES) {
      if (this.#count > STARTS_WITHIN || frame.some((value) => value > NOTHING)) this.#running += 1;
      if (this.#running <= FADES_IN) return null;
    }
    this.#frames.push(frame);
    if (this.#room === null || (!this.speaking && this.#count % ROOM_EVERY === 0)) this.#room = roomOf(joined(this.#frames.slice(-ROOM_FRAMES)), ROOM_SHARE);
    const level = standsOut(frame, 0, this.#room);
    this.#levels.push(level);
    if (!this.speaking) {
      if (this.#running >= FADES_IN + SETTLES && this.#lasts(STARTS_ABOVE)) {
        this.#startedAt = Math.max(0, this.#levels.length - 8);
        this.#peak = Math.max(...this.#levels.slice(-8));
        this.#quietFor = 0;
      } else if (this.#frames.length > ROOM_FRAMES) {
        this.#frames.shift();
        this.#levels.shift();
      }
      return null;
    }
    this.#peak = Math.max(this.#peak, level);
    // A knock on the table does not keep the word going.
    this.#quietFor = level > STILL_SOUND * this.#peak && this.#lasts(STILL_SOUND * this.#peak) ? 0 : this.#quietFor + 1;
    const length = this.#levels.length - this.#startedAt;
    if (this.#quietFor * FRAME_MS < SILENCE_MS && length * FRAME_MS < LONGEST_SOUND_MS) {
      return this.#count % ROOM_EVERY === 0 && length > SILENCE && this.#isEven() ? this.#cut(SILENCE) : null;
    }
    return this.#cut(0);
  }

  /** Most of the last 80 ms were louder than this. */
  #lasts(above: number): boolean {
    let count = 0;
    for (let i = Math.max(0, this.#levels.length - 8); i < this.#levels.length; i += 1) if (this.#levels[i]! > above) count += 1;
    return count >= 5;
  }

  #isEven(): boolean {
    const last = this.#levels.slice(-SILENCE).sort((a, b) => a - b);
    const [low, high] = [last[Math.floor(SILENCE * 0.05)]!, last[Math.floor(SILENCE * 0.95)]!];
    return high - low < EVEN && high < this.#peak - WEAKER;
  }

  /** `without`: this many of the last frames belong to the room, although it was not known. */
  #cut(without: number): Utterance | null {
    const from = Math.max(0, this.#startedAt - LEAD_MS / FRAME_MS);
    const kept = this.#frames.slice(from, this.#frames.length - without);
    const utterance = cutUtterance(joined(kept), this.#room ?? undefined);
    // The silence after this one is the room before the next one.
    this.#frames = this.#frames.slice(-SILENCE);
    const room = this.#room = roomOf(joined(this.#frames), ROOM_SHARE);
    this.#levels = this.#frames.map((frame) => standsOut(frame, 0, room));
    this.#startedAt = -1;
    this.#quietFor = 0;
    return utterance !== null && utterance.mel.length / BANDS >= SHORTEST_SOUND_FRAMES + 4 ? utterance : null;
  }
}

function joined(frames: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(frames.length * BANDS);
  frames.forEach((frame, t) => out.set(frame, t * BANDS));
  return out;
}

/** Samples one mel frame needs beyond its hop; for tests. */
export const WARM_UP = WINDOW - HOP;
