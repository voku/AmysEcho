import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SoundCutter } from "../src/ear/cutter.ts";
import { BANDS, frameCount, HOP, melFrames, SAMPLE_RATE, WINDOW } from "../src/ear/mel.ts";
import { Ear, EMBEDDING, REACH } from "../src/ear/net.ts";
import { cutUtterance, examplePrint, pack, soundDistance, soundPrint, unpack, type Utterance } from "../src/ear/print.ts";
import { Resampler } from "../src/ear/resample.ts";
import { wav } from "../src/ear/wav.ts";
import { modelFile, room, speak, together, WORDS } from "./made.ts";

const reference = JSON.parse(readFileSync(new URL("reference.json", import.meta.url), "utf8")) as { mel60: number[]; ear2: number[] };
const ear = new Ear(modelFile("ear.bin"));
const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let [dot, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) { dot += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
  return dot / Math.sqrt(aa * bb);
};
const heard = (samples: Float32Array): Utterance => {
  const utterance = cutUtterance(melFrames(together(room(0.5), samples, room(0.5))));
  assert.ok(utterance, "something was heard");
  return utterance;
};
/** Feeds a cutter in pieces as a microphone does. */
const cutAll = (cutter: SoundCutter, samples: Float32Array, piece = 1024): Utterance[] => {
  const found: Utterance[] = [];
  for (let at = 0; at < samples.length; at += piece) { const one = cutter.push(samples.subarray(at, at + piece)); if (one !== null) found.push(one); }
  return found;
};

test("spectrum and network answer like the originals", () => {
  const mel = melFrames(together(room(0.4), speak(WORDS.bamu!), room(0.4)));
  reference.mel60.forEach((value, band) => assert.ok(Math.abs(mel[60 * BANDS + band]! - value) < 1e-3, `band ${band}`));
  const rows = ear.embed(mel);
  const third = rows.subarray(2 * EMBEDDING, 3 * EMBEDDING);
  assert.ok(cosine(third, reference.ear2) > 0.99999);
  reference.ear2.forEach((value, i) => assert.ok(Math.abs(third[i]! - value) < 0.15, `${i}: ${third[i]} instead of ${value}`));
});

test("the network refuses what it cannot listen to", () => {
  assert.throws(() => ear.embed(new Float32Array((REACH - 1) * BANDS)), RangeError);
  assert.throws(() => ear.embed(new Float32Array(REACH * BANDS + 1)), RangeError);
  assert.throws(() => new Ear(new ArrayBuffer(1000)));
  assert.equal(frameCount(WINDOW - 1), 0);
  assert.equal(frameCount(WINDOW + HOP), 2);
});

const noise = room(2, 0.05, 3);

test("a word said again is nearer than another word, also louder, slower, higher and in noise", () => {
  const examples = Object.fromEntries(Object.entries(WORDS).map(([name, word]) => [name, examplePrint(heard(speak(word)), ear)]));
  for (const [name, word] of Object.entries(WORDS)) {
    for (const [how, samples] of Object.entries({
      again: speak(word, { seed: 5 }), loud: speak(word, { seed: 6, loud: 0.6 }), quiet: speak(word, { seed: 7, loud: 0.06 }), slow: speak(word, { seed: 8, pace: 1.3 }), high: speak(word, { seed: 9, pitch: 250 }),
      noisy: speak(word, { seed: 10 }).map((value, i) => value + noise[i]!),
    })) {
      const attempt = soundPrint(heard(samples), ear);
      const order = Object.entries(examples).map(([other, example]) => ({ other, distance: soundDistance(attempt, example) })).sort((a, b) => a.distance - b.distance);
      assert.equal(order[0]!.other, name, `${name}, ${how}: ${JSON.stringify(order)}`);
    }
  }
});

test("an example compared with itself is 0 apart, also after it was stored", () => {
  const utterance = heard(speak(WORDS.loa!));
  const example = examplePrint(utterance, ear);
  assert.ok(soundDistance(soundPrint(utterance, ear), example) < 1e-3);
  assert.ok(soundDistance(soundPrint(unpack(pack(utterance)), ear), example) < 0.02);
  // What was listened to once is taken over.
  assert.equal(examplePrint(utterance, ear, example.voice).voice, example.voice);
});

test("the cutter finds every word in a running microphone, however the pieces fall", () => {
  const samples = together(room(1), speak(WORDS.bamu!), room(1.2), speak(WORDS.kiti!), room(1.2), speak(WORDS.loa!), room(1.2));
  for (const piece of [128, 1024, 5000]) {
    const found = cutAll(new SoundCutter(), samples, piece);
    assert.equal(found.length, 3, `pieces of ${piece}`);
    [500, 360, 560].forEach((ms, i) => assert.ok(Math.abs((found[i]!.mel.length / BANDS) * 10 - ms) < 160, `word ${i} has about ${ms} ms`));
  }
});

test("syllables with a short break stay one word", () => {
  const samples = together(room(1), speak(WORDS.bamu!), room(0.25), speak(WORDS.loa!), room(1.2));
  assert.equal(cutAll(new SoundCutter(), samples).length, 1);
});

test("a quiet room, a starting microphone and a click are no word", () => {
  assert.equal(cutAll(new SoundCutter(), room(8)).length, 0);
  // Nothing at all at first, then the room fades in.
  const starts = new Float32Array(5 * SAMPLE_RATE);
  starts.set(room(4.5, 0.004), 0.5 * SAMPLE_RATE);
  assert.equal(cutAll(new SoundCutter(), starts).length, 0);
  assert.equal(cutAll(new SoundCutter(), together(room(1), Float32Array.of(0.5, -0.5, 0.3), room(1.5))).length, 0);
});

test("a noise that does not end is cut off, and the cutter goes on", () => {
  const cutter = new SoundCutter();
  const found = cutAll(cutter, together(room(1), room(9, 0.2), room(2), speak(WORDS.bamu!), room(1.2)));
  assert.ok(found.length >= 1 && found.length <= 4);
  assert.ok(found.every((one) => one.mel.length / BANDS <= 500));
  assert.equal(cutter.speaking, false);
});

test("sound of every microphone arrives at 16 kHz with its pitch, in any pieces", () => {
  for (const rate of [8000, 16_000, 44_100, 48_000, 96_000]) {
    const resampler = new Resampler(rate);
    const tone = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
    const out: number[] = [];
    for (let at = 0; at < tone.length; at += 441) out.push(...resampler.push(tone.subarray(at, at + 441)));
    assert.ok(Math.abs(out.length - SAMPLE_RATE) < 100, `${rate}: ${out.length} samples`);
    const middle = out.slice(1000, 13_000);
    const crossings = middle.filter((value, i) => i > 0 && value >= 0 !== middle[i - 1]! >= 0).length;
    assert.ok(Math.abs(crossings / 2 / (middle.length / SAMPLE_RATE) - 440) < 3, `${rate}: pitch`);
    assert.ok(Math.max(...middle) > 0.95 && Math.max(...middle) < 1.05, `${rate}: loudness`);
  }
  assert.throws(() => new Resampler(Number.NaN), RangeError);
});

test("what a phone cannot hear does not fold back into the voice", () => {
  const resampler = new Resampler(48_000);
  const out = resampler.push(Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((2 * Math.PI * 11_000 * i) / 48_000)));
  assert.ok(Math.max(...out.slice(500, -500).map(Math.abs)) < 0.02);
});

test("a voice sample is a WAV file, raised when it is quiet", async () => {
  const view = new DataView(await wav(Float32Array.of(0, 0.05, -0.05, 0), 16_000).arrayBuffer());
  assert.equal(String.fromCharCode(...new Uint8Array(view.buffer, 0, 4)), "RIFF");
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint32(40, true), 8);
  assert.ok(Math.abs(view.getInt16(46, true) / 32767 - 0.4) < 0.01);
});
