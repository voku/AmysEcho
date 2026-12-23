import assert from "node:assert/strict";
import { test } from "node:test";
import { cutUtterance, pack, readings } from "../src/ear/print.ts";
import { melFrames } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { toTrace } from "../src/eye/trace.ts";
import { Attention, GRACE_MS, LAST_CHANCE_MS, hers, LONGEST_SIGN_WAIT_MS, LONGEST_WAIT_MS, SECOND_CHANCE_MS, type Piece, type Together } from "../src/mind/attention.ts";
import { decide, evidence, speaksFor, verdict } from "../src/mind/decide.ts";
import { EMPTY, LONGEST_MESSAGE, MESSAGE_RESTS_MS, saidNow, spoken, withWord } from "../src/mind/message.ts";
import { Mind } from "../src/mind/mind.ts";
import type { SignTrace, SoundTrace, Word } from "../src/data/types.ts";
import { modelFile, room, sign, SIGNS, speak, together, WORDS } from "./made.ts";

test("nearer is likelier, beyond every limit", () => {
  for (const channel of ["sound", "sign"] as const) {
    let before = Infinity;
    for (let distance = 0; distance < 20; distance += 0.1) { const now = evidence(channel, distance); assert.ok(now < before); before = now; }
  }
});

test("nothing taught, nothing alike: Echo does not guess", () => {
  assert.equal(verdict([]).kind, "unknown");
  assert.equal(verdict([{ wordId: "a", sound: 6 }, { wordId: "b", sign: 5 }]).kind, "unknown");
  assert.equal(verdict([{ wordId: "a" }]).kind, "unknown");
});

test("a single taught word is not offered for just any noise", () => {
  assert.equal(verdict([{ wordId: "a", sound: 3.2 }]).kind, "unknown");
  assert.equal(verdict([{ wordId: "a", sign: 3 }]).kind, "unknown");
  assert.equal(verdict([{ wordId: "a", sound: 1 }]).kind, "sure");
});

test("a sense speaks for a word only when it came near one of its examples", () => {
  assert.ok(speaksFor("sound", 1) && speaksFor("sign", 1));
  assert.ok(!speaksFor("sound", 5) && !speaksFor("sign", undefined));
});

test("a word that clearly fits is sure, two that fit are both offered", () => {
  const sure = verdict([{ wordId: "a", sound: 1 }, { wordId: "b", sound: 3.5 }]);
  assert.equal(sure.kind, "sure");
  assert.equal(sure.kind === "sure" && sure.guesses[0]!.wordId, "a");
  const both = verdict([{ wordId: "a", sound: 1.2 }, { wordId: "b", sound: 1.25 }]);
  assert.equal(both.kind, "maybe");
  assert.equal(both.kind === "maybe" && both.guesses.length, 2);
});

test("sound and sign together decide what neither can alone", () => {
  const found = decide([{ wordId: "a", sound: 1.2, sign: 1.1 }, { wordId: "b", sound: 1.2, sign: 3 }, { wordId: "c", sound: 3.4, sign: 1.1 }]);
  assert.equal(found[0]!.wordId, "a");
  assert.ok(found[0]!.chance > 0.95);
});

test("a hand that scratches a nose does not hide a word that was said clearly", () => {
  assert.equal(verdict([{ wordId: "a", sound: 0.9, sign: 6 }, { wordId: "b", sound: 3.5, sign: 5 }]).kind, "sure");
});

test("chances stay between 0 and 1, also for impossible distances", () => {
  for (const distance of [0, 1e-9, 1e6]) for (const guess of decide([{ wordId: "a", sound: distance, sign: distance }])) assert.ok(guess.chance >= 0 && guess.chance <= 1);
});

const NONE = { sound: false, sign: false };
const piece = <T>(what: T, ms: number, end = 0): Piece<T> => ({ what, ms, end });
type Said = Together<string, string>;
const all = (attempt: Said): Said => ({ sounds: [...attempt.sounds], signs: [...attempt.signs] });
const names = (attempt: Said | null): string[] | undefined => attempt?.sounds.map((one) => one.what);

test("an attempt waits for the second sense, and ends when both rest", () => {
  const attention = new Attention<string, string>();
  assert.equal(attention.answer(0, NONE, all), null);
  attention.heard(piece("sound", 400), 1000);
  assert.equal(attention.answer(1000 + GRACE_MS - 1, NONE, all), null, "she may start to sign now");
  assert.equal(attention.answer(1000 + GRACE_MS, { sound: false, sign: true }, all), null, "she signs");
  attention.saw(piece("sign", 900), 2500);
  assert.deepEqual(attention.answer(2500 + GRACE_MS, NONE, all), { sounds: [piece("sound", 400)], signs: [piece("sign", 900)] });
  assert.equal(attention.answer(99_999, NONE, all), null, "and starts anew");
});

test("people who go on talking do not keep her waiting", () => {
  const attention = new Attention<string, string>();
  attention.heard(piece("her word", 500), 1000);
  attention.heard(piece("an answer", 900), 2800);
  assert.equal(attention.answer(1000 + LONGEST_WAIT_MS - 1, { sound: true, sign: false }, all), null);
  assert.deepEqual(names(attention.answer(1000 + LONGEST_WAIT_MS, { sound: true, sign: false }, all)), ["her word", "an answer"]);
  attention.heard(piece("again", 500), 5000);
  assert.equal(attention.answer(5000 + LONGEST_WAIT_MS, { sound: false, sign: true }, all), null, "a moving hand gets longer");
  assert.notEqual(attention.answer(5000 + LONGEST_SIGN_WAIT_MS, { sound: true, sign: true }, all), null);
});

/** Knows only her word, like Echo; the last time it answers in any case. */
const knows = (attempt: Said, last: boolean): Said | null => (last || attempt.sounds.some((one) => one.what === "her word") ? all(attempt) : null);

test("a question is not the answer: Echo listens on until she speaks", () => {
  const attention = new Attention<string, string>();
  attention.heard(piece("a question", 900), 1000);
  const compared = 1000 + GRACE_MS;
  assert.equal(attention.answer(compared, NONE, knows), null);
  assert.equal(attention.answer(compared + 1500, NONE, () => assert.fail("there is nothing new to compare")), null);
  // She begins late, and is still speaking when time is up.
  assert.equal(attention.answer(compared + SECOND_CHANCE_MS + 200, { sound: true, sign: false }, knows), null);
  attention.heard(piece("her word", 700), compared + SECOND_CHANCE_MS + 900);
  assert.deepEqual(names(attention.answer(compared + SECOND_CHANCE_MS + 900 + GRACE_MS, NONE, knows)), ["a question", "her word"]);
});

test("when nothing known comes, the answer comes all the same, also while others go on talking", () => {
  const attention = new Attention<string, string>();
  attention.heard(piece("unknown", 500), 1000);
  const compared = 1000 + GRACE_MS;
  assert.equal(attention.answer(compared, NONE, knows), null);
  assert.deepEqual(names(attention.answer(compared + SECOND_CHANCE_MS, NONE, knows)), ["unknown"]);

  // Somebody talks without a pause, and is cut off every 4.5 s. She speaks last.
  let ended = 0;
  for (let at = 50; at <= 60_000 && ended === 0; at += 50) {
    if (at % 4500 === 0) attention.heard(piece("talk", 4500), at);
    const answer = attention.answer(at, { sound: true, sign: false }, knows, () => (piece("her word", 600)));
    if (answer !== null) { ended = at; assert.equal(names(answer)!.at(-1), "her word", "what is going on when time is up is compared, too"); }
  }
  assert.ok(ended > 0 && ended <= 4500 + LONGEST_WAIT_MS + LAST_CHANCE_MS + 4500, `after ${ended} ms`);
});

test("her name and then the question: she gets her time after the second one, too", () => {
  const attention = new Attention<string, string>();
  for (const pause of [500, 1500, 2500]) for (const later of [1000, 2000]) {
    const said: [Piece<string>, number][] = [[piece("Amy?", 400), 1000], [piece("What would you like?", 900), 1900 + pause], [piece("her word", 500), 1900 + pause + later + 500]];
    let answer: Said | null = null;
    for (let at = 1000; at <= 15_000 && answer === null; at += 50) {
      for (const [what, end] of said) if (end === at) attention.heard(what, at);
      answer = attention.answer(at, { sound: said.some(([what, end]) => at >= end - what.ms && at < end), sign: false }, knows);
    }
    assert.equal(names(answer)?.at(-1), "her word", `${pause} ms between the two, and she answers after ${later} ms`);
  }
});

test("a sign after a longer movement is compared, too, and does not push out what was there", () => {
  const attention = new Attention<string, string>();
  const waves = (attempt: Said, last: boolean): Said | null => (last || attempt.signs.some((one) => one.what === "wave") ? all(attempt) : null);
  attention.saw(piece("scratches", 400), 900);
  attention.saw(piece("reaches", 2700), 1000);
  assert.equal(attention.answer(1000 + GRACE_MS, NONE, waves), null);
  attention.saw(piece("wave", 900), 3000);
  assert.deepEqual(attention.answer(3000 + GRACE_MS, NONE, waves)!.signs.map((one) => one.what), ["reaches", "wave"], "of movements that come together the longest counts");
});

test("the time she gets begins when the comparison is done, however slow the device is", () => {
  const attention = new Attention<string, string>();
  attention.heard(piece("a question", 900), 1000);
  const [began, done] = [1000 + GRACE_MS, 9000];
  assert.equal(attention.answer(began, NONE, knows, undefined, () => done), null);
  attention.heard(piece("her word", 500), done + 100);
  assert.deepEqual(names(attention.answer(done + 100 + GRACE_MS, NONE, knows)), ["a question", "her word"]);
});

test("of several sounds hers is the one Echo knows, otherwise the first that is no cough", () => {
  const whole = (chances: readonly number[]): { piece: number; chance: number }[] => chances.map((chance, piece) => ({ piece, chance }));
  assert.equal(hers([500, 1200], whole([0.9, 0.1])), 0, "somebody answers her");
  assert.equal(hers([1200, 500], whole([0, 0.9])), 1, "somebody asks before");
  assert.equal(hers([500, 1200], whole([0.1, 0.15])), 0, "nothing known");
  assert.equal(hers([90, 500], whole([0, 0])), 1, "a cough");
  assert.equal(hers([90, 60], whole([0, 0])), 0);
  assert.equal(hers([1500], [{ piece: 0, chance: 0.1 }, { chance: 0.8 }, { chance: 0 }]), 1, "a part of one piece");
});

const heard = (name: string, seed: number): SoundTrace => pack(cutUtterance(melFrames(together(room(0.5), speak(WORDS[name]!, { seed }), room(0.5))))!);
const shown = (name: string, seed: number): SignTrace => toTrace(sign(SIGNS[name]!, { seed, before: 100, after: 100 }));

test("learnt from three examples: her words are found by sound, by sign, and by both; forgotten ones are gone", () => {
  const mind = new Mind(new Ear(modelFile("ear.bin")), new HandNet(modelFile("hand.bin")));
  let cached = 0;
  Object.keys(WORDS).forEach((name, w) => {
    for (const seed of [1, 2, 3]) if (mind.learn({ id: `${name}${seed}`, wordId: name, sound: heard(name, seed), ...(w === 2 ? {} : { sign: shown(["mouth", "wave"][w]!, seed) }) }) !== null) cached += 1;
  });
  assert.equal(cached, 9, "what the ear made of each is handed out once");
  assert.equal(mind.size, 9);
  const first = (attempt: { sound?: SoundTrace; sign?: SignTrace }): string => { const found = mind.compare(attempt); return found.kind === "unknown" ? "unknown" : found.guesses[0]!.wordId; };
  assert.equal(first({ sound: heard("kiti", 11) }), "kiti");
  assert.equal(first({ sign: shown("mouth", 12) }), "bamu");
  assert.equal(first({ sound: heard("bamu", 13), sign: shown("mouth", 13) }), "bamu");
  assert.deepEqual(mind.review("kiti").map((fit) => fit.like), ["kiti", "kiti", "kiti"], "her examples fit each other");
  mind.learn({ id: "wrong", wordId: "kiti", sound: heard("bamu", 21) });
  assert.equal(mind.review("kiti").find((fit) => fit.id === "wrong")!.like, "bamu", "one that got to the wrong word is found");
  mind.forget("wrong");
  const [mine, other] = [heard("bamu", 16), heard("loa", 17)];
  mind.forget("loa1"); mind.forget("loa2"); mind.forget("loa3");
  for (const [pieces, index] of [[[mine, other], 0], [[other, mine], 1]] as const) {
    const found = mind.choose(pieces.map((sound) => piece([sound], 500)));
    assert.equal(found.attempt.piece, index);
    assert.deepEqual(found.attempt.sound, mine);
    assert.deepEqual(found.other, {}, "if it was another word, nobody knows which sound was hers");
    assert.ok(found.verdict.kind !== "unknown" && found.verdict.guesses[0]!.wordId === "bamu");
  }
  for (const seed of [1, 2, 3]) mind.forget(`kiti${seed}`);
  assert.equal(mind.size, 3);
  assert.notEqual(first({ sound: heard("kiti", 14) }), "kiti");
  mind.clear();
  assert.equal(first({ sound: heard("bamu", 15) }), "unknown");
});

test("what the next tile teaches is hers for sure, or nothing", () => {
  const mind = new Mind(new Ear(modelFile("ear.bin")), new HandNet(modelFile("hand.bin")));
  const said = (name: string, seed: number, ms = 500, end = 0): Piece<SoundTrace[]> => piece([heard(name, seed)], ms, end);
  const [mine, again, question] = [said("loa", 17), said("loa", 18), said("kiti", 18)];
  const taught = (...pieces: Piece<SoundTrace[]>[]): SoundTrace | undefined => mind.choose(pieces).other.sound;
  const both = (gap: number): Piece<SoundTrace[]> => piece(readings(cutUtterance(melFrames(together(room(0.5), speak(WORDS.kiti!, { seed: 18, pitch: 120 }), room(gap), speak(WORDS.loa!, { seed: 17 }), room(0.5))))!).map(pack), 1500);
  assert.deepEqual(taught(mine), mine.what[0], "there is only one");
  assert.deepEqual(taught(said("kiti", 18, 90), mine), mine.what[0], "and a cough");
  assert.deepEqual(taught(mine, again), mine.what[0], "she said it twice");
  assert.equal(taught(question, mine), undefined, "one of them was a question, and nobody knows which");
  assert.equal(taught(question, mine, said("kiti", 19)), undefined, "a question that was asked twice");
  for (const gap of [0.3, 0.5]) assert.equal(taught(both(gap)), undefined, "question and answer in one piece");
  // An offer that was wrong is no other case.
  mind.learn({ id: "1", wordId: "kiti", sound: question.what[0]! });
  assert.notEqual(mind.choose([question, mine]).verdict.kind, "unknown");
  assert.equal(taught(question, mine), undefined);
  mind.clear();
  // "Show me!" comes before her sign, her own sound comes with it.
  const [wave, reach] = [piece(shown("wave", 5), 1200, 4000), piece(shown("mouth", 5), 1500, 8000)];
  assert.deepEqual(mind.choose([said("kiti", 18, 500, 2500)], [wave]).other, { sign: wave.what });
  assert.deepEqual(mind.choose([said("loa", 17, 500, 3700)], [wave]).other, { sound: mine.what[0], piece: 0, sign: wave.what });
  assert.deepEqual(mind.choose([], [wave, reach]).other, {}, "two movements, and one of them was no sign");
  assert.deepEqual(mind.choose([], [wave, piece(shown("wave", 6), 1200, 8000)]).other, { sign: wave.what });
  // Taught by sign, it is found among others.
  mind.learn({ id: "2", wordId: "hallo", sign: shown("wave", 1) });
  for (const signs of [[reach, wave], [wave, reach]]) {
    const { attempt, verdict: found } = mind.choose([], signs);
    assert.ok(found.kind !== "unknown" && found.guesses[0]!.wordId === "hallo");
    assert.equal(attempt.sign, wave.what);
  }
});

test("while a word is taught, the oldest pieces are left out whole, and the mark is where the first part ends", () => {
  const mind = new Mind(new Ear(modelFile("ear.bin")), new HandNet(modelFile("hand.bin")));
  const twice = (seed: number, gap: number): Piece<SoundTrace[]> => piece(readings(cutUtterance(melFrames(together(room(0.5), speak(WORDS.bamu!, { seed }), room(gap), speak(WORDS.bamu!, { seed }), room(0.5))))!).map(pack), 1500);
  const pieces = [1, 2, 3].map((seed) => twice(seed, 0.3));
  assert.ok(pieces.every(({ what }) => what.length === 3));
  assert.ok(pieces.some(({ what }) => what[0] === mind.choose(pieces, [], "bamu").attempt.sound), "a whole one, not half of the first");
  // The parent says it first, and she says it again: both parts are equally long.
  const [prompted] = [piece(readings(cutUtterance(melFrames(together(room(0.5), speak(WORDS.loa!, { seed: 3 }), room(0.5), speak(WORDS.bamu!, { seed: 3 }), room(0.5))))!).map(pack), 1500)];
  mind.learn({ id: "1", wordId: "bamu", sound: heard("bamu", 1) });
  assert.equal(mind.choose([prompted], [], "bamu").attempt.sound, prompted.what[2], "only what she said");
});

test("praise right after her word is kept with the example, and does not spoil it", () => {
  const cut = (name: string, seed: number, gap: number, praise: string): SoundTrace[] => readings(cutUtterance(melFrames(together(room(0.5), speak(WORDS[name]!, { seed }), room(gap), speak(WORDS[praise]!, { seed, pitch: 120 }), room(0.5))))!).map(pack);
  const mind = new Mind(new Ear(modelFile("ear.bin")), new HandNet(modelFile("hand.bin")));
  for (const [i, gap] of [0.42, 0.5, 0.58].entries()) {
    const found = mind.choose([piece(cut("bamu", i + 1, gap, "loa"), 1500)], [], "bamu").attempt.sound!;
    assert.ok(found.pausesAt! > 0, "whole, with the place where she was done");
    mind.learn({ id: String(i), wordId: "bamu", sound: found });
  }
  mind.learn({ id: "other", wordId: "kiti", sound: heard("kiti", 1) });
  const alone = mind.choose([piece([heard("bamu", 9)], 500)]);
  assert.ok(alone.verdict.kind === "sure" && alone.verdict.guesses[0]!.wordId === "bamu", "her word alone is known");
  assert.ok(mind.review("bamu").every((fit) => fit.like === "bamu"));
  // In daily life the first part may be a question. It must not count by itself.
  assert.equal(mind.choose([piece(cut("bamu", 12, 0.5, "loa"), 1500)]).attempt.sound!.pausesAt, undefined);
  // It is the mark that does it.
  const near = (): number => mind.candidates({ sound: heard("bamu", 9) }).find((one) => one.wordId === "bamu")!.sound!;
  const before = near();
  for (const [i, gap] of [0.42, 0.5, 0.58].entries()) { const { pausesAt: _, ...bare } = cut("bamu", i + 1, gap, "loa")[0]!; mind.learn({ id: String(i), wordId: "bamu", sound: bare }); }
  assert.ok(near() > before + 0.5, `${near()} without it, ${before} with it`);
});

const word = (id: string, label: string, say = label): Word => ({ id, label, say, picture: "", page: "wichtig", slot: 0, hidden: false, soundsLike: "", signNote: "" });
test("words in a row make a message, the same one again does not, and after a while a new one starts", () => {
  let message = withWord(EMPTY, "a", 1000);
  message = withWord(message, "a", 2000);
  message = withWord(message, "b", 3000);
  assert.deepEqual(message.wordIds, ["a", "b"]);
  assert.deepEqual(withWord(message, "c", 3000 + MESSAGE_RESTS_MS).wordIds, ["c"]);
  for (let i = 0; i < 9; i += 1) message = withWord(message, `w${i}`, 4000);
  assert.equal(message.wordIds.length, LONGEST_MESSAGE);
});

const drink = word("trinken", "Trinken", "Ich möchte etwas trinken.");
test("one word is said as the family wrote it, several as a row", () => {
  assert.equal(spoken([drink]), "Ich möchte etwas trinken.");
  assert.equal(spoken([word("mama", "Mama"), word("hilfe", "Hilfe!", "Hilf mir bitte.")]), "Mama, Hilfe.");
  assert.equal(spoken([word("mama", "Mama"), word("mehr", "Mehr"), drink]), "Mama, mehr Trinken.");
  assert.equal(spoken([word("wo", "Wo?"), word("papa", "Papa")]), "Wo Papa?");
  assert.equal(spoken([]), "");
});

test("a sentence is said for the first word only: nobody knows how the next one goes on", () => {
  assert.equal(saidNow([drink]), "Ich möchte etwas trinken.");
  assert.equal(saidNow([word("nein", "Nein", "Nein."), drink]), "Trinken.");
  assert.equal(saidNow([drink, word("wo", "Wo?")]), "Wo?");
  assert.equal(saidNow([]), "");
});
