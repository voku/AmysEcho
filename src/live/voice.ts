/**
 * The voice that says it clearly for her: the device's own German voice. A
 * tap is never lost: when a device cannot speak, the caller learns it and
 * shows the words large instead.
 */
import { signal, type ReadonlySignal } from "@preact/signals";

const voices = signal<readonly SpeechSynthesisVoice[]>([]);
const speaking = signal(false);
/** True from the first sound until shortly after the last: Echo must not listen to itself. */
export const isSpeaking: ReadonlySignal<boolean> = speaking;
export const germanVoices: ReadonlySignal<readonly SpeechSynthesisVoice[]> = voices;

/** How long the room may still echo after the device stopped speaking. A guess; to be tuned on the device. */
export const TAIL_MS = 400;

const engine = (): SpeechSynthesis | undefined => (typeof window === "undefined" ? undefined : window.speechSynthesis);
/** Safari and every browser on an iPhone or iPad. */
export const onApple = (): boolean => typeof navigator !== "undefined" && /Apple/.test(navigator.vendor ?? "");

/**
 * Better sounding voices first. Apple's "Eloquence" voices (Eddy, Flo, Rocko
 * and others) are made for reading fast to people who know them; strangers
 * hardly understand them.
 */
function rank(voice: SpeechSynthesisVoice): number {
  const id = voice.voiceURI.toLowerCase();
  return id.includes("eloquence") ? 0 : id.includes("premium") ? 3 : id.includes("enhanced") ? 2 : 1;
}

/** Whether the device has told its voices yet; some need a moment. */
const known = signal(false);
export const voicesKnown: ReadonlySignal<boolean> = known;

function read(): void {
  try {
    const all = engine()?.getVoices() ?? [];
    known.value = known.value || all.length > 0;
    voices.value = all.filter((voice) => /^de(?:[-_]|$)/i.test(voice.lang)).sort((a, b) => rank(b) - rank(a));
  } catch {
    voices.value = [];
  }
}

export function startVoices(): void {
  read();
  // Browsers fill the list in the background.
  engine()?.addEventListener?.("voiceschanged", read);
}

/**
 * The voice to speak with: the chosen one, else the best one that works
 * without a network. "device" means the device chooses itself: on an iPhone
 * the list may hold nothing but Eloquence voices although a clear one is
 * there. "none": all German voices need a server, and a sentence of hers is
 * not sent to one unasked.
 */
export function pickVoice(all: readonly SpeechSynthesisVoice[], chosen: string, apple = onApple()): SpeechSynthesisVoice | "device" | "none" {
  const best = all.find((voice) => voice.voiceURI === chosen) ?? all.find((voice) => voice.localService);
  if (best === undefined) return apple && all.length > 0 ? "device" : "none";
  return apple && best.voiceURI !== chosen && rank(best) === 0 ? "device" : best;
}

/** How long a tap waits for a device that has not told its voices yet. */
const VOICES_WITHIN_MS = 1500;
async function waitForVoices(): Promise<void> {
  for (const end = Date.now() + VOICES_WITHIN_MS; !known.value && Date.now() < end; read()) await new Promise((resolve) => setTimeout(resolve, 50));
}

let turn = 0;
/** Without a sign of life for this long the device has dropped the sentence. */
const STARTS_WITHIN_MS = 2500;

/** Says `text`. Resolves "spoken" when it is over, "silent" when the device could not say it. */
export async function say(text: string, { voice: chosen = "", rate = 0.9 }: { readonly voice?: string; readonly rate?: number } = {}): Promise<"spoken" | "silent"> {
  const mine = (turn += 1);
  const speech = engine();
  try {
    speech?.cancel();
  } catch {
    // Nothing was running.
  }
  if (!known.value) read();
  // An iPhone speaks only while the tap is being handled, so there is no time to wait there; all its voices are on the device.
  if (!known.value && !onApple() && speech !== undefined) {
    await waitForVoices();
    if (mine !== turn) return "spoken";
  }
  // Some Android devices name their voices only after they have spoken once.
  const voice = known.value ? pickVoice(voices.value, chosen) : onApple() || /Android/.test(navigator.userAgent) ? "device" : "none";
  if (speech === undefined || voice === "none" || text === "") {
    speaking.value = false;
    return "silent";
  }
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    if (voice !== "device") utterance.voice = voice;
    utterance.lang = voice === "device" ? "de-DE" : voice.lang;
    utterance.rate = rate;
    let over = false;
    let started = false;
    const end = (result: "spoken" | "silent"): void => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      clearTimeout(start);
      setTimeout(() => { if (mine === turn) speaking.value = false; }, TAIL_MS);
      resolve(result);
    };
    // Not every engine reports the end. Generous: 0.15 s per character on top of 3 s.
    const limit = setTimeout(() => end("spoken"), 3000 + text.length * 150);
    // An iPhone drops what is not said in a tap, without a word about it.
    const start = setTimeout(() => { if (!started && !speech.speaking && !speech.pending) end("silent"); }, STARTS_WITHIN_MS);
    utterance.onstart = () => { started = true; };
    utterance.onend = () => end("spoken");
    utterance.onerror = (event) => end(event.error === "interrupted" || event.error === "canceled" ? "spoken" : "silent");
    speaking.value = true;
    try {
      speech.speak(utterance);
    } catch {
      end("silent");
    }
  });
}

/** Inside a tap: allows an iPhone to speak later without one. Nothing is to be heard. */
export function allowSpeaking(): void {
  if (!onApple()) return;
  try {
    const nothing = new SpeechSynthesisUtterance(" ");
    nothing.volume = 0;
    engine()?.speak(nothing);
  } catch {
    // Then the words are shown large.
  }
}

export function hush(): void {
  turn += 1;
  try {
    engine()?.cancel();
  } catch {
    // Nothing was running.
  }
  speaking.value = false;
}
