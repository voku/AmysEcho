/** The message she is putting together: one word, or a few in a row ("Mama", "trinken"). */
import type { Word } from "../data/types.ts";

export interface Message { readonly wordIds: readonly string[]; readonly at: number }

export const EMPTY: Message = { wordIds: [], at: 0 };
export const LONGEST_MESSAGE = 5;
/** After this long without a new word the next one starts a new message. */
export const MESSAGE_RESTS_MS = 20_000;

/** The message after choosing `wordId`. The same word twice in a row stays one word: it is said again, not written twice. */
export function withWord(message: Message, wordId: string, now: number): Message {
  const running = now - message.at < MESSAGE_RESTS_MS ? message.wordIds : [];
  if (running.at(-1) === wordId) return { wordIds: running, at: now };
  return { wordIds: [...running, wordId].slice(-LONGEST_MESSAGE), at: now };
}

/** These lead to the next word: "Mehr Saft", "Wo Papa?". Between all others is a small pause. */
const LEADING = new Set(["mehr", "nochmal", "haben", "wo", "was", "ich", "du"]);
const bare = (word: Word): string => word.label.replace(/[.!?]+$/u, "");

/** One word is said the way the family wrote it; several are said as a row of words, because nobody but her knows the sentence. */
export function spoken(words: readonly Word[]): string {
  if (words.length <= 1) return words[0]?.say ?? "";
  const inside = (word: Word, i: number): string => (i > 0 && LEADING.has(word.id) ? bare(word).charAt(0).toLowerCase() + bare(word).slice(1) : bare(word));
  const row = words.map((word, i) => inside(word, i) + (i === words.length - 1 ? "" : LEADING.has(word.id) ? " " : ", ")).join("");
  return row + (words.some((word) => word.label.endsWith("?")) ? "?" : ".");
}

/**
 * What is said when a word is tapped. Only the first one of a message gets
 * its whole sentence: "Nein." and then "Ich möchte etwas essen." would say
 * the opposite of what she means.
 */
export function saidNow(words: readonly Word[]): string {
  const last = words.at(-1);
  if (last === undefined) return "";
  return words.length === 1 ? last.say : /[.!?]$/u.test(last.label) ? last.label : `${last.label}.`;
}
