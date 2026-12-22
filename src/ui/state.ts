import { effect, signal } from "@preact/signals";
import { Family, type Learnt } from "../data/family.ts";
import { MemoryDrawer, onForeignWrite, openDrawer } from "../data/drawer.ts";
import type { SignTrace, SoundTrace, Word } from "../data/types.ts";
import { Echo } from "../live/echo.ts";
import { germanVoices, hush, say } from "../live/voice.ts";
import { speaksFor, type Guess } from "../mind/decide.ts";
import { EMPTY, saidNow, withWord } from "../mind/message.ts";

export type Screen =
  | { readonly at: "home" } | { readonly at: "passport" }
  /** Her message in large letters; or `text`, when something else could not be said aloud. */
  | { readonly at: "show"; readonly text?: string; readonly back?: Screen }
  | { readonly at: "family" } | { readonly at: "word"; readonly wordId: string } | { readonly at: "teach"; readonly wordId: string }
  | { readonly at: "settings" } | { readonly at: "welcome" };

export let family: Family;
export let echo: Echo;

export const screen = signal<Screen>({ at: "home" });
export const message = signal(EMPTY);
export const page = signal("wichtig");
/** One short line for the person holding the device; goes away by itself. */
export const notice = signal<{ readonly text: string; readonly undo?: () => void } | null>(null);
export const storageLost = signal(false);
/** Whether the browser has promised not to throw the examples away; null while nobody knows. */
export const storageKept = signal<boolean | null>(null);

const LAST_CHILD = "amys-echo:child";
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let toldAt = 0;

export function tell(text: string, undo?: () => void): void {
  notice.value = { text, ...(undo === undefined ? {} : { undo }) };
  toldAt = Date.now();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = null; }, undo === undefined ? 5000 : 9000);
}

/** A notice belongs to the screen it came up on, or to the one that opened with it. */
export function dropOldNotice(): void { if (Date.now() - toldAt > 500) notice.value = null; }

type Heard = { readonly sound?: SoundTrace; readonly sign?: SignTrace; readonly voice?: Blob };
/** An attempt Echo could not place. The next tile she taps tells what it was. */
export const puzzle = signal<Heard | null>(null);
/** Later, the next tile has nothing to do with it any more. */
const PUZZLE_MS = 45_000;
let puzzleTimer: ReturnType<typeof setTimeout> | undefined;

export function askAbout(attempt: Heard): void {
  puzzle.value = attempt;
  clearTimeout(puzzleTimer);
  puzzleTimer = setTimeout(dropPuzzle, PUZZLE_MS);
}
export function dropPuzzle(): void {
  clearTimeout(puzzleTimer);
  puzzle.value = null;
}

export async function boot(): Promise<void> {
  try {
    family = new Family(await openDrawer());
    await family.open(localStorage.getItem(LAST_CHILD));
    onForeignWrite(() => void family.refresh().catch((error: unknown) => console.warn("Not read again:", error)));
  } catch (error) {
    // The board has to work on a device that refuses to store anything.
    console.warn("Storage unavailable:", error);
    storageLost.value = true;
    family = new Family(new MemoryDrawer());
    await family.create("Kind");
  }
  echo = new Echo(family, () => tell("Ich habe nichts gehört und nichts gesehen. Tippt auf ein Bild, oder versucht es noch einmal."));
  let shown: string | undefined;
  effect(() => {
    const now = family.child.value?.id;
    if (now === shown) return;
    shown = now;
    // What one child said must never become an example of another.
    dropPuzzle();
    lastLearnt = null;
    message.value = EMPTY;
    echo.dismiss();
  });
  void keepStorage();
}

/** Asks the browser not to throw the examples away when space gets short. */
export async function keepStorage(): Promise<void> {
  const storage = navigator.storage;
  storageKept.value = await storage?.persisted?.().catch(() => false) || await storage?.persist?.().catch(() => false) || false;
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

let toldAboutVoice = false;
/** Says it; when the device has no voice for it, the words are shown large instead. */
export async function speakOut(text: string): Promise<void> {
  if (text === "") return;
  // Never both at once: Echo would hear itself, and an iPhone would switch the microphone off.
  const listening = echo.makeRoom();
  const from = screen.value;
  const result = await say(text, voiceOptions());
  if (listening && result === "spoken" && screen.value === from && echo.phase.value === "rest" && echo.answer.value === null) void echo.listen();
  if (result !== "silent") return;
  const now = screen.value;
  if (now.at !== "show") screen.value = now.at === "home" ? { at: "show" } : { at: "show", text, back: now };
  if (toldAboutVoice) return;
  toldAboutVoice = true;
  tell(germanVoices.value.length === 0
    ? "Dieses Gerät hat keine deutsche Stimme. Darum steht es hier groß."
    : "Die deutsche Stimme dieses Geräts braucht Internet. Ihr könnt sie in den Einstellungen wählen. Bis dahin steht es hier groß.");
}

/** What was last learnt from a tap, so that it can be taken back with the word. */
let lastLearnt: Promise<Learnt | null> | null = null;

/** She chose a word: on the board, or from what Echo offered. */
export async function choose(wordId: string): Promise<void> {
  if (family.word(wordId) === undefined) return;
  lastLearnt = null;
  message.value = withWord(message.value, wordId, Date.now());
  await speakOut(saidNow(wordsOf(message.value.wordIds)));
}

/** She answered Echo's question. Echo then goes on listening or rests, as the family chose. */
export function chooseAndGoOn(wordId: string): void {
  void choose(wordId).then(() => {
    if (family.child.value?.settings.stayAwake === true && screen.value.at === "home" && echo.phase.value === "rest" && echo.answer.value === null && puzzle.value === null) void echo.listen();
  });
}

/** Empties the message. If its last word was just learnt from, that is taken back too: she tapped the wrong picture. */
export function clearMessage(): void {
  hush();
  message.value = EMPTY;
  const learnt = lastLearnt;
  lastLearnt = null;
  void learnt?.then(async (one) => {
    if (one === null) return;
    await family.unlearn(one);
    tell("Weg. Echo hat es sich auch nicht gemerkt.");
  });
}

/**
 * Keeps what was heard and seen as an example of the word it turned out to
 * be. When her sign told Echo the word and the sound did not, the sound may
 * have been somebody else's question; then only the sign is kept.
 */
export async function learnFrom(wordId: string, attempt: Heard, guess?: Guess): Promise<Learnt | null> {
  const settings = family.child.value?.settings;
  if (settings?.learnDaily !== true) return null;
  const { voice: heard, sound, sign } = attempt;
  const [soundFits, signFits] = [speaksFor("sound", guess?.sound), speaksFor("sign", guess?.sign)];
  const onlySign = signFits && !soundFits;
  const onlySound = soundFits && !signFits;
  const voice = onlySign ? undefined : heard;
  const traces = { ...(sound === undefined || (onlySign && sign !== undefined) ? {} : { sound }), ...(sign === undefined || (onlySound && sound !== undefined) ? {} : { sign }) };
  const learning = (async (): Promise<Learnt | null> => {
    try {
      const learnt = await family.learn(wordId, traces, "daily");
      if (settings.keepVoice && voice !== undefined && family.media("voice", wordId) === undefined) await family.setMedia("voice", wordId, voice);
      return learnt;
    } catch (error) {
      failed(error);
      return null;
    }
  })();
  lastLearnt = learning;
  return learning;
}

function failed(error: unknown): void {
  console.warn("Not stored:", error);
  tell(error instanceof DOMException && error.name === "QuotaExceededError" ? "Das konnte nicht gespeichert werden: Der Speicher ist voll." : "Das konnte nicht gespeichert werden. Schließt Echo und öffnet es wieder.");
}

/** Runs a change and tells the person when the device refuses to store it. */
export async function keep(change: Promise<unknown>): Promise<boolean> {
  try {
    await change;
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}
