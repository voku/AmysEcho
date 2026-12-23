/** What is stored on the device. Nothing here ever leaves it, except inside the encrypted backup a parent saves. */

export type Side = "left" | "right";

/**
 * One utterance as numbers, not as a recording: 32 loudness bands per 10 ms,
 * and the background in each band. Kept raw enough that a better ear can
 * read the old examples again: nobody has to teach twice.
 */
export interface SoundTrace {
  readonly v: 1;
  /** Mel values * 1000, `BANDS` per frame. */
  readonly mel: Int16Array;
  readonly background: Int16Array;
  /** The frame at which a long pause begins. Perhaps she was done there, and the rest is somebody else's "Super!". */
  readonly pausesAt?: number;
}

/** One sign as joint positions over time (src/eye/trace.ts); no picture. */
export interface SignTrace {
  readonly v: 1;
  /** Milliseconds from the first frame. */
  readonly times: Uint16Array;
  /** `POINTS * 2` numbers per frame, in thousandths of the picture's height; `MISSING` where nothing was seen. */
  readonly points: Int16Array;
}

export interface Word {
  readonly id: string;
  /** The word on the tile. */
  readonly label: string;
  /** What the device says for it. */
  readonly say: string;
  /** "lib:<name>" for a bundled picture, "own" for one in the media store, "" for none. */
  readonly picture: string;
  readonly page: string;
  /** Fixed place on its page. A tile never moves by itself. */
  readonly slot: number;
  readonly hidden: boolean;
  /** How it sounds when she says it, written down by the family: "tinte" for trinken. */
  readonly soundsLike: string;
  /** How she signs it, in words. */
  readonly signNote: string;
}

export type Origin = "taught" | "daily";

export interface Example {
  readonly id: string;
  readonly childId: string;
  readonly wordId: string;
  readonly at: number;
  readonly origin: Origin;
  readonly sound?: SoundTrace;
  readonly sign?: SignTrace;
}

export type MediaKind = "picture" | "voice" | "demo";
/** A picture of a tile, a sample of her voice (only when the family wants it), or an adult's clip that shows the sign. */
export interface Media {
  readonly childId: string;
  readonly kind: MediaKind;
  readonly wordId: string;
  readonly blob: Blob;
}

export interface Settings {
  /** Which senses Echo uses. */
  readonly ears: boolean;
  readonly eyes: boolean;
  readonly camera: "user" | "environment";
  /** She sees herself while Echo watches. Off for children whom the picture distracts. */
  readonly mirror: boolean;
  /** Echo listens on after each word until it is tapped. */
  readonly stayAwake: boolean;
  /** Confirmed words become new examples. */
  readonly learnDaily: boolean;
  /** Echo speaks without a tap when it is sure. Off unless the family turns it on. */
  readonly speakWhenSure: boolean;
  /** Short samples of her voice are kept, so that others can listen themselves into it. */
  readonly keepVoice: boolean;
  readonly voice: string;
  readonly rate: number;
  readonly skin: number;
  readonly hair: number;
}

export interface Child {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  /** Pages the family has switched off; so a page that comes with a new version is there by itself. */
  readonly pagesOff: readonly string[];
  /** In first person, for people who meet her. */
  readonly intro: string;
  readonly settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  ears: true, eyes: true, camera: "user", mirror: true, stayAwake: false, learnDaily: true, speakWhenSure: false, keepVoice: false,
  voice: "", rate: 0.9, skin: 1, hair: 1,
};

export const DEFAULT_INTRO = "Ich spreche und gebärde. Gib mir ein bisschen Zeit. Frag mich etwas, das ich mit Ja oder Nein beantworten kann. Sag mir ehrlich, wenn du mich nicht verstanden hast.";
