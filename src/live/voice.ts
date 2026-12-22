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

function read(): void {
  try {
    voices.value = (engine()?.getVoices() ?? []).filter((voice) => /^de(?:[-_]|$)/i.test(voice.lang));
  } catch {
    voices.value = [];
  }
}

export function startVoices(): void {
  read();
  // Browsers fill the list in the background.
  engine()?.addEventListener?.("voiceschanged", read);
}

/** The chosen voice, else one that works without a network, else none: a sentence of hers is not sent to a server unasked. */
export function pickVoice(all: readonly SpeechSynthesisVoice[], chosen: string): SpeechSynthesisVoice | undefined {
  return all.find((voice) => voice.voiceURI === chosen) ?? all.find((voice) => voice.localService);
}

let turn = 0;

/** Says `text`. Resolves "spoken" when it is over, "silent" when the device could not say it. */
export function say(text: string, { voice: chosen = "", rate = 0.9 }: { readonly voice?: string; readonly rate?: number } = {}): Promise<"spoken" | "silent"> {
  const mine = (turn += 1);
  const speech = engine();
  const voice = pickVoice(voices.value, chosen);
  try {
    speech?.cancel();
  } catch {
    // Nothing was running.
  }
  if (speech === undefined || voice === undefined || text === "") {
    speaking.value = false;
    return Promise.resolve("silent");
  }
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = rate;
    let over = false;
    const end = (result: "spoken" | "silent"): void => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      setTimeout(() => { if (mine === turn) speaking.value = false; }, TAIL_MS);
      resolve(result);
    };
    // Not every engine reports the end. Generous: 0.15 s per character on top of 3 s.
    const limit = setTimeout(() => end("spoken"), 3000 + text.length * 150);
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

export function hush(): void {
  turn += 1;
  try {
    engine()?.cancel();
  } catch {
    // Nothing was running.
  }
  speaking.value = false;
}
