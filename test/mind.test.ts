import assert from "node:assert/strict";
import { test } from "node:test";
import { cutUtterance, pack } from "../src/ear/print.ts";
import { melFrames } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { toTrace } from "../src/eye/trace.ts";
import { Attention, GRACE_MS } from "../src/mind/attention.ts";
import { decide, evidence, verdict } from "../src/mind/decide.ts";
import { EMPTY, LONGEST_MESSAGE, MESSAGE_RESTS_MS, spoken, withWord } from "../src/mind/message.ts";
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
test("an attempt waits for the second sense, and ends when both rest", () => {
  const attention = new Attention<string, string>();
  assert.equal(attention.complete(0, NONE), null);
  attention.heard({ what: "sound", ms: 400 }, 1000);
  assert.equal(attention.complete(1000 + GRACE_MS - 1, NONE), null, "she may start to sign now");
  assert.equal(attention.complete(1000 + GRACE_MS, { sound: false, sign: true }), null, "she signs");
  attention.saw({ what: "sign", ms: 900 }, 2500);
  assert.deepEqual(attention.complete(2500 + GRACE_MS, NONE), { sound: "sound", sign: "sign" });
  assert.equal(attention.complete(9999, NONE), null, "and starts anew");
});

test("of two sounds in one attempt the longer one counts", () => {
  const attention = new Attention<string, string>();
  attention.heard({ what: "word", ms: 500 }, 0);
  attention.heard({ what: "cough", ms: 100 }, 100);
  assert.deepEqual(attention.complete(5000, NONE), { sound: "word" });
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
  for (const seed of [1, 2, 3]) mind.forget(`kiti${seed}`);
  assert.equal(mind.size, 6);
  assert.notEqual(first({ sound: heard("kiti", 14) }), "kiti");
  mind.clear();
  assert.equal(first({ sound: heard("bamu", 15) }), "unknown");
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

test("one word is said as the family wrote it, several as a row", () => {
  assert.equal(spoken([word("a", "Trinken", "Ich möchte etwas trinken.")]), "Ich möchte etwas trinken.");
  assert.equal(spoken([word("a", "Mama"), word("b", "Hilfe!", "Hilf mir bitte.")]), "Mama, Hilfe.");
  assert.equal(spoken([]), "");
});
