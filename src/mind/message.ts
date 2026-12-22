/** The message she is putting together: one word, or a few in a row ("Mama", "trinken"). */
import type { Word } from "../data/types.ts";

export interface Message { readonly wordIds: readonly string[]; readonly at: number }

export const EMPTY: Message = { wordIds: [], at: 0 };
export const LONGEST_MESSAGE = 5;
/** After this long without a new word the next one starts a new message. */
export const MESSAGE_RESTS_MS = 45_000;

/** The message after choosing `wordId`. The same word twice in a row stays one word: it is said again, not written twice. */
export function withWord(message: Message, wordId: string, now: number): Message {
  const running = now - message.at < MESSAGE_RESTS_MS ? message.wordIds : [];
  if (running.at(-1) === wordId) return { wordIds: running, at: now };
  return { wordIds: [...running, wordId].slice(-LONGEST_MESSAGE), at: now };
}

/** One word is said the way the family wrote it; several are said as a row of words, because nobody but her knows the sentence. */
export function spoken(words: readonly Word[]): string {
  if (words.length === 1) return words[0]!.say;
  return words.length === 0 ? "" : `${words.map((word) => word.label.replace(/[.!?]+$/u, "")).join(", ")}.`;
}
