/**
 * Everything the app knows, as signals the screens read, and the few ways to
 * change it. Each change is written first and shown only when it is stored.
 */
import { signal, type ReadonlySignal } from "@preact/signals";
import { keyOf, type Change, type Drawer, type StoredWord } from "./drawer.ts";
import { DEFAULT_INTRO, DEFAULT_SETTINGS, type Child, type Example, type Media, type MediaKind, type Origin, type Settings, type SignTrace, type SoundTrace, type Word } from "./types.ts";
import { firstWords } from "./vocabulary.ts";

/** Taught examples per word; more add nothing measurable and slow the phone down. */
export const MOST_TAUGHT = 12;
/** Examples from daily use per word. A new one replaces the oldest: her sounds change, and Echo has to follow. */
export const MOST_DAILY = 8;
export const NAME_LENGTH = 30;
export const TEXT_LENGTH = 200;

/** An example that was just stored, and the oldest ones that made room for it. */
export interface Learnt { readonly example: Example; readonly replaced: readonly Example[] }

/**
 * One take of a round of teaching is thrown away: what has to come back for
 * it. `round` holds what each take has pushed out. In a long round a later
 * take may have pushed this one out; then that one must not bring it back.
 */
export function thrownAway(round: Map<string, readonly Example[]>, take: Example): Learnt {
  const replaced = round.get(take.id) ?? [];
  round.delete(take.id);
  for (const [id, old] of round) round.set(id, old.flatMap((one) => (one.id === take.id ? replaced : [one])));
  return { example: take, replaced };
}

export function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One line of text a person typed, without invisible characters; null when nothing is left. */
export function cleanText(text: string, longest = TEXT_LENGTH): string {
  return [...text.normalize("NFC").replace(/[\p{Cc}\p{Zl}\p{Zp}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/gu, " ").replace(/\s+/gu, " ").trim()].slice(0, longest).join("");
}

/** How to talk about the child: without the day that tells a restored child from the one that is there. */
export function calledName(child: Child | null): string { return child?.name.replace(/ \(\d{1,2}\.\d{1,2}\.(, \d+)?\)$/u, "") ?? "euer Kind"; }

const byPlace = (a: Word, b: Word): number => a.slot - b.slot;

/** The wanted place on a page, or the first free one. The place of a hidden word is free: "Oma Inge" can take it. */
function freeSlot(words: readonly Word[], page: string, wanted = 0): number {
  const taken = new Set(words.filter((word) => word.page === page && !word.hidden).map((word) => word.slot));
  if (!taken.has(wanted)) return wanted;
  let slot = 0;
  while (taken.has(slot)) slot += 1;
  return slot;
}

export class Family {
  readonly #drawer: Drawer;
  readonly #children = signal<readonly Child[]>([]);
  readonly #child = signal<Child | null>(null);
  readonly #words = signal<readonly StoredWord[]>([]);
  readonly #examples = signal<readonly Example[]>([]);
  readonly #media = signal<ReadonlyMap<string, Media>>(new Map());
  #line: Promise<unknown> = Promise.resolve();

  constructor(drawer: Drawer) { this.#drawer = drawer; }

  get drawer(): Drawer { return this.#drawer; }
  get children(): ReadonlySignal<readonly Child[]> { return this.#children; }
  get child(): ReadonlySignal<Child | null> { return this.#child; }
  get words(): ReadonlySignal<readonly Word[]> { return this.#words; }
  get examples(): ReadonlySignal<readonly Example[]> { return this.#examples; }

  /** One change after the other: each starts from what the one before has stored, even when a single tap causes two. */
  #inTurn<T>(change: () => Promise<T>): Promise<T> {
    const result = this.#line.then(change);
    this.#line = result.catch(() => undefined);
    return result;
  }

  /** Reads again what another window has changed. */
  refresh(): Promise<void> { return this.open(this.#child.value?.id ?? null); }

  /** Opens the child used last on this device. */
  open(preferred: string | null): Promise<void> { return this.#inTurn(() => this.#open(preferred)); }

  async #open(preferred: string | null): Promise<void> {
    this.#children.value = (await this.#drawer.all("children")).sort((a, b) => a.createdAt - b.createdAt);
    const child = this.#children.value.find((one) => one.id === preferred) ?? this.#children.value[0];
    if (child !== undefined) await this.#show(child.id);
    else this.#clear();
  }

  show(childId: string): Promise<void> { return this.#inTurn(() => this.#show(childId)); }

  async #show(childId: string): Promise<void> {
    const child = this.#children.value.find((one) => one.id === childId);
    if (child === undefined) throw new Error("no such child");
    const [words, examples, media] = await Promise.all([
      this.#drawer.all("words", childId), this.#drawer.all("examples", childId), this.#drawer.all("media", childId),
    ]);
    // Words that came with a newer version are added; words that came with the app can be hidden, but not deleted.
    const here = new Set(words.map((word) => word.id));
    const added: StoredWord[] = [];
    for (const word of firstWords()) if (!here.has(word.id)) added.push({ ...word, childId, slot: freeSlot([...words, ...added], word.page, word.slot) });
    // When they cannot be stored now, they are made again next time; the child's own data must open all the same.
    if (added.length > 0) await this.#drawer.write(added.map((value): Change => ({ put: "words", value }))).catch((error: unknown) => console.warn("New words not stored:", error));
    // A setting added by a newer version gets its default.
    this.#child.value = { ...child, settings: { ...DEFAULT_SETTINGS, ...child.settings } };
    this.#words.value = [...words, ...added].sort(byPlace);
    this.#examples.value = examples.sort((a, b) => a.at - b.at);
    this.#media.value = new Map(media.map((one) => [keyOf("media", one), one]));
  }

  #clear(): void {
    this.#child.value = null;
    this.#words.value = [];
    this.#examples.value = [];
    this.#media.value = new Map();
  }

  create(name: string, settings: Partial<Settings> = {}): Promise<Child> {
    return this.#inTurn(async () => {
      const clean = cleanText(name, NAME_LENGTH);
      if (clean === "") throw new RangeError("a name is needed");
      const child: Child = { id: newId(), name: clean, createdAt: Date.now(), pagesOff: [], intro: DEFAULT_INTRO, settings: { ...DEFAULT_SETTINGS, ...settings } };
      await this.#drawer.write([
        { put: "children", value: child },
        ...firstWords().map((word): Change => ({ put: "words", value: { ...word, childId: child.id } })),
      ]);
      this.#children.value = [...this.#children.value, child];
      await this.#show(child.id);
      return child;
    });
  }

  /** Adds a child that comes complete, from a backup, and shows it. */
  adopt(child: Child, records: readonly Change[]): Promise<void> {
    return this.#inTurn(async () => {
      await this.#drawer.write([{ put: "children", value: child }, ...records]);
      this.#children.value = [...this.#children.value, child];
      await this.#show(child.id);
    });
  }

  #current(): Child {
    const child = this.#child.value;
    if (child === null) throw new Error("no child is open");
    return child;
  }

  change(change: Partial<Pick<Child, "name" | "intro" | "pagesOff">> & { readonly settings?: Partial<Settings> }): Promise<void> {
    return this.#inTurn(async () => {
      const old = this.#current();
      const next: Child = { ...old, ...change, settings: { ...old.settings, ...change.settings } };
      await this.#drawer.write([{ put: "children", value: next }]);
      this.#children.value = this.#children.value.map((one) => (one.id === next.id ? next : one));
      if (this.#child.value?.id === next.id) this.#child.value = next;
    });
  }

  /** Removes the child with everything that belongs to it. */
  remove(childId: string): Promise<void> {
    return this.#inTurn(async () => {
      const shelves = ["words", "examples", "media", "voices"] as const;
      const found = await Promise.all(shelves.map(async (shelf) => (await this.#drawer.all(shelf, childId)).map((value): Change => ({ drop: shelf, key: keyOf(shelf, value) }))));
      await this.#drawer.write([{ drop: "children", key: childId }, ...found.flat()]);
      this.#children.value = this.#children.value.filter((one) => one.id !== childId);
      if (this.#child.value?.id !== childId) return;
      const next = this.#children.value[0];
      if (next === undefined) this.#clear();
      else await this.#show(next.id);
    });
  }

  word(id: string): Word | undefined { return this.#words.value.find((word) => word.id === id); }

  /** Changes what is given and leaves the rest as it is. */
  saveWord(id: string, change: Partial<Omit<Word, "id" | "slot">>): Promise<void> {
    return this.#inTurn(async () => {
      const old = this.word(id);
      if (old === undefined) throw new RangeError("no such word");
      const word = { ...old, ...change };
      // What the device says follows a corrected name, unless the family has written its own sentence.
      if (change.label !== undefined && change.say === undefined && old.say === old.label) word.say = change.label;
      if (word.page !== old.page || (old.hidden && !word.hidden)) word.slot = freeSlot(this.#words.value.filter((one) => one.id !== id), word.page, word.page === old.page ? old.slot : 0);
      await this.#store(word);
    });
  }

  async #store(word: Word): Promise<void> {
    const childId = this.#current().id;
    const label = cleanText(word.label, 40);
    if (label === "") throw new RangeError("a word needs a name");
    const stored: StoredWord = { ...word, childId, label, say: cleanText(word.say) || label, soundsLike: cleanText(word.soundsLike, 80), signNote: cleanText(word.signNote) };
    const photo = word.picture === "own" ? undefined : this.media("picture", word.id);
    await this.#drawer.write([{ put: "words", value: stored }, ...(photo === undefined ? [] : [{ drop: "media", key: keyOf("media", photo) } as const])]);
    this.#words.value = [...this.#words.value.filter((one) => one.id !== word.id), stored].sort(byPlace);
    if (photo !== undefined) this.#media.value = new Map([...this.#media.value].filter(([, one]) => one !== photo));
  }

  /** A new word on the first free place of its page, so that no other tile moves. */
  addWord(label: string, page: string, picture = ""): Promise<Word> {
    return this.#inTurn(async () => {
      const clean = cleanText(label, 40);
      const word: Word = { id: `eigen-${newId()}`, label: clean, say: clean, picture, page, slot: freeSlot(this.#words.value, page), hidden: false, soundsLike: "", signNote: "" };
      await this.#store(word);
      return word;
    });
  }

  removeWord(id: string): Promise<void> {
    return this.#inTurn(async () => {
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
    });
  }

  examplesOf(wordId: string): readonly Example[] { return this.#examples.value.filter((one) => one.wordId === wordId); }

  /** Keeps an attempt as an example of `wordId`; the oldest one of the same origin makes room when the word has enough. */
  learn(wordId: string, attempt: { readonly sound?: SoundTrace; readonly sign?: SignTrace }, origin: Origin): Promise<Learnt | null> {
    return this.#inTurn(async () => {
      if (attempt.sound === undefined && attempt.sign === undefined) return null;
      const child = this.#current();
      if (this.word(wordId) === undefined) return null;
      const example: Example = { id: newId(), childId: child.id, wordId, at: Date.now(), origin, ...(attempt.sound === undefined ? {} : { sound: attempt.sound }), ...(attempt.sign === undefined ? {} : { sign: attempt.sign }) };
      const same = this.examplesOf(wordId).filter((one) => one.origin === origin);
      const replaced = same.slice(0, Math.max(0, same.length + 1 - (origin === "taught" ? MOST_TAUGHT : MOST_DAILY)));
      await this.#exchange(replaced, [example]);
      return { example, replaced };
    });
  }

  /** Takes a new example back; what had made room for it returns. */
  unlearn({ example, replaced }: Learnt): Promise<void> {
    return this.#inTurn(async () => { if (this.#examples.value.some((one) => one.id === example.id)) await this.#exchange([example], replaced); });
  }

  /** Deletes examples. What is returned can be given to `bringBack`. */
  forget(exampleIds: readonly string[]): Promise<readonly Example[]> {
    return this.#inTurn(async () => {
      const gone = this.#examples.value.filter((one) => exampleIds.includes(one.id));
      if (gone.length > 0) await this.#exchange(gone, []);
      return gone;
    });
  }

  bringBack(examples: readonly Example[]): Promise<void> {
    return this.#inTurn(() => this.#exchange([], examples.filter((one) => this.word(one.wordId) !== undefined && one.childId === this.#child.value?.id)));
  }

  async #exchange(drop: readonly Example[], put: readonly Example[]): Promise<void> {
    await this.#drawer.write([
      ...put.map((value): Change => ({ put: "examples", value })),
      ...drop.flatMap((one): Change[] => [{ drop: "examples", key: keyOf("examples", one) }, { drop: "voices", key: keyOf("examples", one) }]),
    ]);
    const gone = new Set(drop.map((one) => one.id));
    this.#examples.value = [...this.#examples.value.filter((one) => !gone.has(one.id)), ...put].sort((a, b) => a.at - b.at);
  }

  media(kind: MediaKind, wordId: string): Media | undefined {
    const child = this.#child.value;
    return child === null ? undefined : this.#media.value.get(`${child.id}/${kind}/${wordId}`);
  }

  setMedia(kind: MediaKind, wordId: string, blob: Blob | null): Promise<void> {
    return this.#inTurn(async () => {
      const media: Media = { childId: this.#current().id, kind, wordId, blob: blob ?? new Blob() };
      const key = keyOf("media", media);
      await this.#drawer.write([blob === null ? { drop: "media", key } : { put: "media", value: media }]);
      const next = new Map(this.#media.value);
      if (blob === null) next.delete(key);
      else next.set(key, media);
      this.#media.value = next;
    });
  }

  /** Deletes every sample of her voice, for when the family changes its mind. */
  dropVoices(): Promise<void> {
    return this.#inTurn(async () => {
      const samples = [...this.#media.value.values()].filter((one) => one.kind === "voice");
      await this.#drawer.write(samples.map((one): Change => ({ drop: "media", key: keyOf("media", one) })));
      this.#media.value = new Map([...this.#media.value].filter(([, one]) => one.kind !== "voice"));
    });
  }
}
