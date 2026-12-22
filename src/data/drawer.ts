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

/** Not "amys-echo": that database belongs to the first NG version and stays untouched. */
const DATABASE = "amys-echo-2";

function wait<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export function openDrawer(): Promise<Drawer> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { for (const shelf of SHELVES) request.result.createObjectStore(shelf); };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB cannot be opened"));
    request.onblocked = () => reject(new Error("IndexedDB is blocked by another open tab"));
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve({
        async all(shelf, childId) {
          const range = shelf === "children" ? undefined : IDBKeyRange.bound(`${childId ?? ""}/`, `${childId ?? ""}/\uffff`);
          return wait(database.transaction(shelf).objectStore(shelf).getAll(range));
        },
        write(changes) {
          return new Promise((done, failed) => {
            if (changes.length === 0) { done(); return; }
            const transaction = database.transaction([...new Set(changes.map((change) => ("put" in change ? change.put : change.drop)))], "readwrite");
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
          });
        },
      } satisfies Drawer);
    };
  });
}
