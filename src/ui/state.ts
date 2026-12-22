import { signal } from "@preact/signals";
import { Family } from "../data/family.ts";
import { MemoryDrawer, openDrawer } from "../data/drawer.ts";
import type { SignTrace, SoundTrace, Word } from "../data/types.ts";
import { Echo } from "../live/echo.ts";
import { say } from "../live/voice.ts";
import { EMPTY, spoken, withWord } from "../mind/message.ts";

export type Screen =
  | { readonly at: "home" } | { readonly at: "show" } | { readonly at: "passport" }
  | { readonly at: "family" } | { readonly at: "word"; readonly wordId: string } | { readonly at: "teach"; readonly wordId: string }
  | { readonly at: "settings" } | { readonly at: "welcome" };

export let family: Family;
export let echo: Echo;

export const screen = signal<Screen>({ at: "home" });
export const message = signal(EMPTY);
export const page = signal("wichtig");
/** An attempt Echo could not place. The next tile she taps tells what it was. */
export const puzzle = signal<{ readonly sound?: SoundTrace; readonly sign?: SignTrace; readonly voice?: Blob } | null>(null);
/** One short line for the person holding the device; goes away by itself. */
export const notice = signal("");
export const storageLost = signal(false);

const LAST_CHILD = "amys-echo:child";
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

export function tell(text: string): void {
  notice.value = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ""; }, 5000);
}

export async function boot(): Promise<void> {
  try {
    family = new Family(await openDrawer());
    await family.open(localStorage.getItem(LAST_CHILD));
  } catch (error) {
    // The board has to work on a device that refuses to store anything.
    console.warn("Storage unavailable:", error);
    storageLost.value = true;
    family = new Family(new MemoryDrawer());
    await family.create("Kind");
  }
  echo = new Echo(family);
  // Ask the browser not to throw the examples away when space gets short.
  void navigator.storage?.persist?.().catch(() => false);
}

export function remember(childId: string): void {
  try {
    localStorage.setItem(LAST_CHILD, childId);
  } catch {
    // Then the first child opens next time.
  }
}

export function wordsOf(ids: readonly string[]): Word[] {
  return ids.flatMap((id) => family.word(id) ?? []);
}

export function voiceOptions(): { voice: string; rate: number } {
  const settings = family.child.value?.settings;
  return { voice: settings?.voice ?? "", rate: settings?.rate ?? 0.9 };
}

/** Says it; when the device has no voice for it, the words are shown large instead. */
export async function speakOut(text: string): Promise<void> {
  if (text === "") return;
  if (await say(text, voiceOptions()) === "silent") {
    screen.value = { at: "show" };
    tell("Dieses Gerät hat keine deutsche Stimme. Darum steht es hier groß.");
  }
}

/** She chose a word: on the board, or from what Echo offered. */
export function choose(wordId: string): void {
  const word = family.word(wordId);
  if (word === undefined) return;
  message.value = withWord(message.value, wordId, Date.now());
  void speakOut(spoken([word]));
}

/** Keeps what was heard and seen as an example of the word it turned out to be. */
export async function learnFrom(wordId: string, attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace; readonly voice?: Blob }): Promise<void> {
  const settings = family.child.value?.settings;
  if (settings?.learnDaily !== true) return;
  try {
    await family.learn(wordId, { ...(attempt.sound === undefined ? {} : { sound: attempt.sound }), ...(attempt.sign === undefined ? {} : { sign: attempt.sign }) }, "daily");
    if (settings.keepVoice && attempt.voice !== undefined && family.media("voice", wordId) === undefined) await family.setMedia("voice", wordId, attempt.voice);
  } catch (error) {
    console.warn("Example not stored:", error);
    tell("Das konnte nicht gespeichert werden. Ist der Speicher voll?");
  }
}

/** Runs a change and tells the person when the device refuses to store it. */
export async function keep(change: Promise<unknown>): Promise<boolean> {
  try {
    await change;
    return true;
  } catch (error) {
    console.warn("Not stored:", error);
    tell("Das konnte nicht gespeichert werden. Ist der Speicher voll?");
    return false;
  }
}
