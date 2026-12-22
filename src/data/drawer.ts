/**
 * The device's storage: IndexedDB in the browser, a plain map in tests.
 * Every `write` is one transaction: all of it happens or nothing.
 */
import type { Child, Example, Media, Word } from "./types.ts";

/** What the ear made of an example, so that a start does not have to listen to everything again. Not part of a backup. */
export interface CachedVoice { readonly childId: string; readonly exampleId: string; readonly ear: string; readonly voice: Float32Array }

export interface StoredWord extends Word { readonly childId: string }
export interface Records {
  readonly children: Child;
  readonly words: StoredWord;
  readonly examples: Example;
  readonly media: Media;
  readonly voices: CachedVoice;
}
export type Shelf = keyof Records;
export const SHELVES: readonly Shelf[] = ["children", "words", "examples", "media", "voices"];

export type Change = {
  [S in Shelf]: { readonly put: S; readonly value: Records[S] } | { readonly drop: S; readonly key: string }
}[Shelf];

export interface Drawer {
  /** All records of one child; for "children", all children. */
  all<S extends Shelf>(shelf: S, childId?: string): Promise<Records[S][]>;
  write(changes: readonly Change[]): Promise<void>;
}

/** The key a record is stored under. */
export function keyOf<S extends Shelf>(shelf: S, value: Records[S]): string {
  switch (shelf) {
    case "children": return (value as Child).id;
    case "words": return `${(value as StoredWord).childId}/${(value as StoredWord).id}`;
    case "examples": return `${(value as Example).childId}/${(value as Example).id}`;
    case "voices": return `${(value as CachedVoice).childId}/${(value as CachedVoice).exampleId}`;
    default: return `${(value as Media).childId}/${(value as Media).kind}/${(value as Media).wordId}`;
  }
}

export class MemoryDrawer implements Drawer {
  readonly #shelves = new Map<Shelf, Map<string, unknown>>(SHELVES.map((shelf) => [shelf, new Map()]));

  all<S extends Shelf>(shelf: S, childId?: string): Promise<Records[S][]> {
    const found = [...this.#shelves.get(shelf)!].filter(([key]) => shelf === "children" || key.startsWith(`${childId ?? ""}/`)).map(([, value]) => value as Records[S]);
    return Promise.resolve(found);
  }

  write(changes: readonly Change[]): Promise<void> {
    for (const change of changes) {
      if ("put" in change) this.#shelves.get(change.put)!.set(keyOf(change.put, change.value), structuredClone(change.value));
      else this.#shelves.get(change.drop)!.delete(change.key);
    }
    return Promise.resolve();
  }
}

const DATABASE = "amys-echo-2";
/** Belongs to the first NG version. It is not read; the family can delete it in the settings. */
export const OLD_DATABASE = "amys-echo";

function wait<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function connect(onGone: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { for (const shelf of SHELVES) request.result.createObjectStore(shelf); };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB cannot be opened"));
    request.onblocked = () => reject(new Error("IndexedDB is blocked by another open tab"));
    request.onsuccess = () => {
      const database = request.result;
      database.onclose = onGone;
      database.onversionchange = () => { onGone(); database.close(); };
      resolve(database);
    };
  });
}

/** Changes with every write, so that another window of the app notices that it has to read again. */
const STAMP = "amys-echo:written";
const stamp = (): string | null => { try { return localStorage.getItem(STAMP); } catch { return null; } };
let mine: string | null = null;

/** Calls back when another window has changed something: at once, or when this one is looked at again. */
export function onForeignWrite(changed: () => void): void {
  mine = stamp();
  const check = (): void => {
    const now = stamp();
    if (now === mine) return;
    mine = now;
    changed();
  };
  addEventListener("storage", (event) => { if (event.key === STAMP) check(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}

function wrote(changes: readonly Change[]): void {
  if (changes.every((change) => ("put" in change ? change.put : change.drop) === "voices")) return;
  try {
    mine = String(Math.random());
    localStorage.setItem(STAMP, mine);
  } catch {
    // Then other windows find out when they are opened again.
  }
}

export async function openDrawer(): Promise<Drawer> {
  let database: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    database ??= connect(() => { database = null; }).catch((error: unknown) => { database = null; throw error; });
    return database;
  };
  /** Browsers close the connection of an app that was in the background for long; then it is opened again. */
  const using = async <T>(work: (database: IDBDatabase) => Promise<T>): Promise<T> => {
    try {
      return await work(await open());
    } catch (error) {
      if (!(error instanceof DOMException) || !["InvalidStateError", "UnknownError"].includes(error.name)) throw error;
      database = null;
      return work(await open());
    }
  };
  await open();
  return {
    all: (shelf, childId) => using((base) => {
      const range = shelf === "children" ? undefined : IDBKeyRange.bound(`${childId ?? ""}/`, `${childId ?? ""}/\uffff`);
      return wait(base.transaction(shelf).objectStore(shelf).getAll(range));
    }),
    async write(changes) {
      if (changes.length === 0) return;
      await using((base) => new Promise<void>((done, failed) => {
        const transaction = base.transaction([...new Set(changes.map((change) => ("put" in change ? change.put : change.drop)))], "readwrite");
        transaction.oncomplete = () => done();
        transaction.onabort = () => failed(transaction.error ?? new Error("IndexedDB write was undone"));
        try {
          for (const change of changes) {
            if ("put" in change) transaction.objectStore(change.put).put(change.value, keyOf(change.put, change.value));
            else transaction.objectStore(change.drop).delete(change.key);
          }
        } catch (error) {
          transaction.abort();
          failed(error);
        }
      }));
      wrote(changes);
    },
  };
}
