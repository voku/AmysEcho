/**
 * What did she mean? Puts together what was heard and what was seen.
 *
 * Every taught word gets evidence per channel: how much more likely this
 * distance is when the attempt IS that word than when it is another one (log
 * odds). Evidence of independent channels adds up, so a sound that fits two
 * words and a sign that fits two words can together leave only one. "None of
 * the taught words" always takes part as a candidate of its own.
 */
export type Channel = "sound" | "sign";

/**
 * Log odds from distance: `at - per * distance`, fitted on people who are not
 * in the test numbers (docs/recognition.md). The same word said or signed
 * again is about 1 away.
 */
const FIT: Record<Channel, { readonly at: number; readonly per: number }> = {
  sound: { at: 11, per: 4 },
  sign: { at: 14, per: 6 },
};
/**
 * How far one channel can speak against a word. She may say a word without
 * its sign, sign it with another sound, or scratch her nose meanwhile: that
 * must not rule the word out.
 */
const AGAINST = -1;
/** Above this, more nearness says little more. */
const CLEARLY = 7;
/** Beyond both limits only the order of the words is kept. */
const BEYOND_CLEARLY = 0.25;
const BEYOND_AGAINST = 0.02;

export function evidence(channel: Channel, distance: number): number {
  const { at, per } = FIT[channel];
  const value = at - per * distance;
  if (value > CLEARLY) return CLEARLY + (value - CLEARLY) * BEYOND_CLEARLY;
  return value < AGAINST ? AGAINST + (value - AGAINST) * BEYOND_AGAINST : value;
}

/** Whether a channel spoke for the word rather than against it. */
export function speaksFor(channel: Channel, distance: number | undefined): boolean { return distance !== undefined && evidence(channel, distance) > 0; }

/** One taught word: the distance of the attempt to its nearest example per channel; absent when there is nothing to compare. */
export interface Candidate { readonly wordId: string; readonly sound?: number; readonly sign?: number }
export interface Guess { readonly wordId: string; readonly chance: number; readonly sound?: number; readonly sign?: number }

/** All candidates, likeliest first, each with its chance between 0 and 1. The chances add up to less than 1: the rest is "something else". */
export function decide(candidates: readonly Candidate[]): Guess[] {
  const weights = candidates.map((candidate) => Math.exp(
    (candidate.sound === undefined ? 0 : evidence("sound", candidate.sound))
    + (candidate.sign === undefined ? 0 : evidence("sign", candidate.sign)),
  ));
  const compared = candidates.filter((c) => c.sound !== undefined || c.sign !== undefined);
  // More taught words mean more chances for a lucky match, so "none of them" grows with them. With a single word
  // it still has to outweigh one that does not fit at all: otherwise the first word would be offered for every noise.
  const unknown = Math.max(2, compared.length);
  const total = unknown + weights.reduce((sum, weight, i) => sum + (compared.includes(candidates[i]!) ? weight : 0), 0);
  return candidates
    .map((candidate, i) => ({ ...candidate, chance: compared.includes(candidate) ? weights[i]! / total : 0 }))
    .sort((a, b) => b.chance - a.chance);
}

/** From here on a word is offered to be tapped. */
export const OFFER_FROM = 0.2;
/** From here on it is offered alone and large. */
export const SURE_FROM = 0.8;
export const MOST_OFFERS = 3;

export type Verdict =
  | { readonly kind: "sure"; readonly guesses: readonly Guess[] }
  | { readonly kind: "maybe"; readonly guesses: readonly Guess[] }
  | { readonly kind: "unknown" };

/** What to show for an attempt. Nothing here ever speaks: a person taps first. */
export function verdict(candidates: readonly Candidate[]): Verdict {
  const guesses = decide(candidates).filter((guess) => guess.chance >= OFFER_FROM).slice(0, MOST_OFFERS);
  if (guesses.length === 0) return { kind: "unknown" };
  return { kind: guesses[0]!.chance >= SURE_FROM ? "sure" : "maybe", guesses };
}
