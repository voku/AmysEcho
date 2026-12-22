import assert from "node:assert/strict";
import { test } from "node:test";
import { cutUtterance, pack } from "../src/ear/print.ts";
import { melFrames } from "../src/ear/mel.ts";
import { Ear } from "../src/ear/net.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { toTrace } from "../src/eye/trace.ts";
import { Attention, GRACE_MS, hers, LONGEST_SIGN_WAIT_MS, LONGEST_WAIT_MS } from "../src/mind/attention.ts";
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
test("an attempt waits for the second sense, and ends when both rest", () => {
  const attention = new Attention<string, string>();
  assert.equal(attention.complete(0, NONE), null);
  attention.heard({ what: "sound", ms: 400 }, 1000);
  assert.equal(attention.complete(1000 + GRACE_MS - 1, NONE), null, "she may start to sign now");
  assert.equal(attention.complete(1000 + GRACE_MS, { sound: false, sign: true }), null, "she signs");
  attention.saw({ what: "sign", ms: 900 }, 2500);
  assert.deepEqual(attention.complete(2500 + GRACE_MS, NONE), { sounds: [{ what: "sound", ms: 400 }], sign: "sign" });
  assert.equal(attention.complete(9999, NONE), null, "and starts anew");
});

test("people who go on talking do not keep her waiting", () => {
  const attention = new Attention<string, string>();
  attention.heard({ what: "her word", ms: 500 }, 1000);
  attention.heard({ what: "an answer", ms: 900 }, 2800);
  assert.equal(attention.complete(1000 + LONGEST_WAIT_MS - 1, { sound: true, sign: false }), null);
  assert.deepEqual(attention.complete(1000 + LONGEST_WAIT_MS, { sound: true, sign: false })?.sounds.map((one) => one.what), ["her word", "an answer"]);
  attention.heard({ what: "again", ms: 500 }, 5000);
  assert.equal(attention.complete(5000 + LONGEST_WAIT_MS, { sound: false, sign: true }), null, "a moving hand gets longer");
  assert.notEqual(attention.complete(5000 + LONGEST_SIGN_WAIT_MS, { sound: true, sign: true }), null);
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
    const found = mind.choose(pieces.map((sound) => ({ what: [sound], ms: 500 })));
    assert.equal(found.piece, index);
    assert.equal(found.sound, mine);
    assert.ok(found.verdict.kind !== "unknown" && found.verdict.guesses[0]!.wordId === "bamu");
  }
  for (const seed of [1, 2, 3]) mind.forget(`kiti${seed}`);
  assert.equal(mind.size, 3);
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
