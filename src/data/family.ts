/**
 * Everything the app knows, as signals the screens read, and the few ways to
 * change it. Each change is written first and shown only when it is stored.
 */
import { signal, type ReadonlySignal } from "@preact/signals";
import { keyOf, type Change, type Drawer, type StoredWord } from "./drawer.ts";
import { DEFAULT_INTRO, DEFAULT_SETTINGS, type Child, type Example, type Media, type MediaKind, type Origin, type Settings, type SignTrace, type SoundTrace, type Word } from "./types.ts";
import { firstWords, PAGES } from "./vocabulary.ts";

/** Taught examples per word; more add nothing measurable and slow the phone down. */
export const MOST_TAUGHT = 12;
/** Examples from daily use per word. A new one replaces the oldest: her sounds change, and Echo has to follow. */
export const MOST_DAILY = 8;
export const NAME_LENGTH = 30;
export const TEXT_LENGTH = 200;

export function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One line of text a person typed, without invisible characters; null when nothing is left. */
export function cleanText(text: string, longest = TEXT_LENGTH): string {
  return [...text.normalize("NFC").replace(/[\p{Cc}\p{Zl}\p{Zp}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/gu, " ").replace(/\s+/gu, " ").trim()].slice(0, longest).join("");
}

const byPlace = (a: Word, b: Word): number => a.slot - b.slot;

export class Family {
  readonly #drawer: Drawer;
  readonly #children = signal<readonly Child[]>([]);
  readonly #child = signal<Child | null>(null);
  readonly #words = signal<readonly StoredWord[]>([]);
  readonly #examples = signal<readonly Example[]>([]);
  readonly #media = signal<ReadonlyMap<string, Media>>(new Map());

  constructor(drawer: Drawer) { this.#drawer = drawer; }

  get drawer(): Drawer { return this.#drawer; }
  get children(): ReadonlySignal<readonly Child[]> { return this.#children; }
  get child(): ReadonlySignal<Child | null> { return this.#child; }
  get words(): ReadonlySignal<readonly Word[]> { return this.#words; }
  get examples(): ReadonlySignal<readonly Example[]> { return this.#examples; }

  /** Opens the child used last on this device. */
  async open(preferred: string | null): Promise<void> {
    this.#children.value = (await this.#drawer.all("children")).sort((a, b) => a.createdAt - b.createdAt);
    const child = this.#children.value.find((one) => one.id === preferred) ?? this.#children.value[0];
    if (child !== undefined) await this.show(child.id);
    else this.#clear();
  }

  async show(childId: string): Promise<void> {
    const child = this.#children.value.find((one) => one.id === childId);
    if (child === undefined) throw new Error("no such child");
    const [words, examples, media] = await Promise.all([
      this.#drawer.all("words", childId), this.#drawer.all("examples", childId), this.#drawer.all("media", childId),
    ]);
    // A setting added by a newer version gets its default.
    this.#child.value = { ...child, settings: { ...DEFAULT_SETTINGS, ...child.settings } };
    this.#words.value = words.sort(byPlace);
    this.#examples.value = examples.sort((a, b) => a.at - b.at);
    this.#media.value = new Map(media.map((one) => [keyOf("media", one), one]));
  }

  #clear(): void {
    this.#child.value = null;
    this.#words.value = [];
    this.#examples.value = [];
    this.#media.value = new Map();
  }

  async create(name: string, settings: Partial<Settings> = {}): Promise<Child> {
    const clean = cleanText(name, NAME_LENGTH);
    if (clean === "") throw new RangeError("a name is needed");
    const child: Child = { id: newId(), name: clean, createdAt: Date.now(), pages: PAGES.map((page) => page.id), intro: DEFAULT_INTRO, settings: { ...DEFAULT_SETTINGS, ...settings } };
    await this.#drawer.write([
      { put: "children", value: child },
      ...firstWords().map((word): Change => ({ put: "words", value: { ...word, childId: child.id } })),
    ]);
    this.#children.value = [...this.#children.value, child];
    await this.show(child.id);
    return child;
  }

  /** Adds a child that comes complete, from a backup, and shows it. */
  async adopt(child: Child, records: readonly Change[]): Promise<void> {
    await this.#drawer.write([{ put: "children", value: child }, ...records]);
    this.#children.value = [...this.#children.value, child];
    await this.show(child.id);
  }

  #current(): Child {
    const child = this.#child.value;
    if (child === null) throw new Error("no child is open");
    return child;
  }

  async change(change: Partial<Pick<Child, "name" | "intro" | "pages">> & { readonly settings?: Partial<Settings> }): Promise<void> {
    const old = this.#current();
    const next: Child = { ...old, ...change, settings: { ...old.settings, ...change.settings } };
    await this.#drawer.write([{ put: "children", value: next }]);
    this.#children.value = this.#children.value.map((one) => (one.id === next.id ? next : one));
    if (this.#child.value?.id === next.id) this.#child.value = next;
  }

  /** Removes the child with everything that belongs to it. */
  async remove(childId: string): Promise<void> {
    const shelves = ["words", "examples", "media", "voices"] as const;
    const found = await Promise.all(shelves.map(async (shelf) => (await this.#drawer.all(shelf, childId)).map((value): Change => ({ drop: shelf, key: keyOf(shelf, value) }))));
    await this.#drawer.write([{ drop: "children", key: childId }, ...found.flat()]);
    this.#children.value = this.#children.value.filter((one) => one.id !== childId);
    if (this.#child.value?.id !== childId) return;
    const next = this.#children.value[0];
    if (next === undefined) this.#clear();
    else await this.show(next.id);
  }

  word(id: string): Word | undefined { return this.#words.value.find((word) => word.id === id); }

  async saveWord(word: Word): Promise<void> {
    const childId = this.#current().id;
    const stored: StoredWord = {
      ...word, childId, label: cleanText(word.label, 40), say: cleanText(word.say) || cleanText(word.label, 40),
      soundsLike: cleanText(word.soundsLike, 80), signNote: cleanText(word.signNote),
    };
    if (stored.label === "") throw new RangeError("a word needs a name");
    await this.#drawer.write([{ put: "words", value: stored }]);
    this.#words.value = [...this.#words.value.filter((one) => one.id !== word.id), stored].sort(byPlace);
  }

  /** A new word on the first free place of its page, so that no other tile moves. */
  async addWord(label: string, page: string, picture = ""): Promise<Word> {
    const taken = new Set(this.#words.value.filter((word) => word.page === page).map((word) => word.slot));
    let slot = 0;
    while (taken.has(slot)) slot += 1;
    const word: Word = { id: `eigen-${newId()}`, label: cleanText(label, 40), say: cleanText(label, 40), picture, page, slot, hidden: false, soundsLike: "", signNote: "" };
    await this.saveWord(word);
    return word;
  }

  async removeWord(id: string): Promise<void> {
    const childId = this.#current().id;
    const examples = this.#examples.value.filter((one) => one.wordId === id);
    const media = [...this.#media.value.values()].filter((one) => one.wordId === id);
    await this.#drawer.write([
      { drop: "words", key: `${childId}/${id}` },
      ...examples.flatMap((one): Change[] => [{ drop: "examples", key: keyOf("examples", one) }, { drop: "voices", key: keyOf("examples", one) }]),
      ...media.map((one): Change => ({ drop: "media", key: keyOf("media", one) })),
    ]);
    this.#words.value = this.#words.value.filter((word) => word.id !== id);
    this.#examples.value = this.#examples.value.filter((one) => one.wordId !== id);
    this.#media.value = new Map([...this.#media.value].filter(([, one]) => one.wordId !== id));
  }

  examplesOf(wordId: string): readonly Example[] { return this.#examples.value.filter((one) => one.wordId === wordId); }

  /** Keeps an attempt as an example of `wordId`; the oldest one of the same origin makes room when the word has enough. */
  async learn(wordId: string, attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace }, origin: Origin): Promise<Example | null> {
    if (attempt.sound === undefined && attempt.sign === undefined) return null;
    const child = this.#current();
    if (this.word(wordId) === undefined) return null;
    const example: Example = { id: newId(), childId: child.id, wordId, at: Date.now(), origin, ...attempt };
    const same = this.examplesOf(wordId).filter((one) => one.origin === origin);
    const surplus = same.slice(0, Math.max(0, same.length + 1 - (origin === "taught" ? MOST_TAUGHT : MOST_DAILY)));
    await this.#drawer.write([
      { put: "examples", value: example },
      ...surplus.flatMap((one): Change[] => [{ drop: "examples", key: keyOf("examples", one) }, { drop: "voices", key: keyOf("examples", one) }]),
    ]);
    if (this.#child.value?.id === child.id) this.#examples.value = [...this.#examples.value.filter((one) => !surplus.includes(one)), example];
    return example;
  }

  async forget(exampleId: string): Promise<void> {
    const example = this.#examples.value.find((one) => one.id === exampleId);
    if (example === undefined) return;
    await this.#drawer.write([{ drop: "examples", key: keyOf("examples", example) }, { drop: "voices", key: keyOf("examples", example) }]);
    this.#examples.value = this.#examples.value.filter((one) => one.id !== exampleId);
  }

  media(kind: MediaKind, wordId: string): Media | undefined {
    const child = this.#child.value;
    return child === null ? undefined : this.#media.value.get(`${child.id}/${kind}/${wordId}`);
  }

  async setMedia(kind: MediaKind, wordId: string, blob: Blob | null): Promise<void> {
    const media: Media = { childId: this.#current().id, kind, wordId, blob: blob ?? new Blob() };
    const key = keyOf("media", media);
    await this.#drawer.write([blob === null ? { drop: "media", key } : { put: "media", value: media }]);
    const next = new Map(this.#media.value);
    if (blob === null) next.delete(key);
    else next.set(key, media);
    this.#media.value = next;
  }

  /** Deletes every sample of her voice, for when the family changes its mind. */
  async dropVoices(): Promise<void> {
    const samples = [...this.#media.value.values()].filter((one) => one.kind === "voice");
    await this.#drawer.write(samples.map((one): Change => ({ drop: "media", key: keyOf("media", one) })));
    this.#media.value = new Map([...this.#media.value].filter(([, one]) => one.kind !== "voice"));
  }
}
