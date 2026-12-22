import assert from "node:assert/strict";
import { test } from "node:test";
import { BackupError, backupName, openBackup, sealBackup } from "../src/data/backup.ts";
import { keyOf, MemoryDrawer, SHELVES, type Change } from "../src/data/drawer.ts";
import { cleanText, Family, MOST_DAILY, MOST_TAUGHT } from "../src/data/family.ts";
import type { SoundTrace } from "../src/data/types.ts";
import { firstWords, PAGES } from "../src/data/vocabulary.ts";
import { toTrace } from "../src/eye/trace.ts";
import { sign, SIGNS } from "./made.ts";

const sound = (value = 1): SoundTrace => ({ v: 1, mel: new Int16Array(32 * 20).fill(value), background: new Int16Array(32).fill(-value) });
const shown = toTrace(sign(SIGNS.wave!));
const PASSWORD = "nur ein Test";
/** Few rounds: the real number takes most of a second each time. */
const ROUNDS = 10;
const quick = async (file: Blob, change: (bytes: Uint8Array) => void): Promise<Blob> => { const bytes = new Uint8Array(await file.arrayBuffer()); change(bytes); return new Blob([bytes]); };

async function started(): Promise<Family> {
  const family = new Family(new MemoryDrawer());
  await family.create("Testkind");
  return family;
}

test("the first words have a picture, a place of their own and something to say", () => {
  const words = firstWords();
  assert.equal(new Set(words.map((word) => word.id)).size, words.length);
  assert.equal(new Set(words.map((word) => `${word.page}/${word.slot}`)).size, words.length);
  for (const word of words) {
    assert.ok(word.label !== "" && word.say !== "" && word.picture.startsWith("lib:"), word.id);
    assert.ok(PAGES.some((page) => page.id === word.page), word.id);
  }
  const first = words.filter((word) => word.page === "wichtig").map((word) => word.id);
  for (const id of ["ja", "nein", "hilfe", "aua", "stopp"]) assert.ok(first.includes(id), `${id} is on the first page`);
});

test("a new child has the first words; what is changed is there after a restart", async () => {
  const drawer = new MemoryDrawer();
  const family = new Family(drawer);
  const child = await family.create("  Test\u0000kind  ", { eyes: false });
  assert.equal(child.name, "Test kind");
  await family.saveWord({ ...family.word("trinken")!, soundsLike: "tinte" });
  await family.learn("trinken", { sound: sound() }, "taught");
  await family.change({ settings: { rate: 1.1 } });

  const again = new Family(drawer);
  await again.open(child.id);
  assert.equal(again.child.value?.settings.eyes, false);
  assert.equal(again.child.value?.settings.rate, 1.1);
  assert.equal(again.word("trinken")?.soundsLike, "tinte");
  assert.equal(again.examplesOf("trinken").length, 1);
});

test("nothing is shown that could not be stored", async () => {
  class Full extends MemoryDrawer { full = false; override write(changes: readonly Change[]): Promise<void> { return this.full ? Promise.reject(new Error("full")) : super.write(changes); } }
  const drawer = new Full();
  const family = new Family(drawer);
  await family.create("Testkind");
  drawer.full = true;
  await assert.rejects(family.learn("trinken", { sound: sound() }, "taught"));
  await assert.rejects(family.saveWord({ ...family.word("trinken")!, label: "Anders" }));
  assert.equal(family.examples.value.length, 0);
  assert.equal(family.word("trinken")!.label, "Trinken");
});

test("new examples replace the oldest of the same origin, taught ones are never pushed out by daily ones", async () => {
  const family = await started();
  for (let i = 0; i < MOST_TAUGHT + 2; i += 1) await family.learn("mehr", { sound: sound(i) }, "taught");
  for (let i = 0; i < MOST_DAILY + 3; i += 1) await family.learn("mehr", { sound: sound(100 + i) }, "daily");
  const values = family.examplesOf("mehr").map((one) => one.sound!.mel[0]);
  assert.equal(values.length, MOST_TAUGHT + MOST_DAILY);
  assert.equal(Math.min(...values.map(Number)), 2);
  assert.ok(!values.includes(102) && values.includes(103));
  assert.equal((await family.drawer.all("examples", family.child.value!.id)).length, MOST_TAUGHT + MOST_DAILY);
  assert.equal(await family.learn("mehr", {}, "taught"), null, "nothing heard, nothing learnt");
  assert.equal(await family.learn("gibt-es-nicht", { sound: sound() }, "taught"), null);
});

test("a new word takes a free place; no other tile moves", async () => {
  const family = await started();
  const before = new Map(family.words.value.map((word) => [word.id, `${word.page}/${word.slot}`]));
  const word = await family.addWord("Oma Inge", "menschen");
  assert.ok(!before.has(word.id) && ![...before.values()].includes(`${word.page}/${word.slot}`));
  for (const [id, place] of before) assert.equal(`${family.word(id)!.page}/${family.word(id)!.slot}`, place);
  await assert.rejects(family.addWord(" \u200B ", "menschen"));
});

test("a word, a child: what is deleted leaves nothing behind", async () => {
  const family = await started();
  const first = family.child.value!;
  const example = (await family.learn("trinken", { sound: sound(), sign: shown }, "taught"))!;
  await family.drawer.write([{ put: "voices", value: { childId: first.id, exampleId: example.id, ear: "x", voice: new Float32Array(3) } }]);
  await family.setMedia("voice", "trinken", new Blob(["a"], { type: "audio/wav" }));
  await family.setMedia("demo", "trinken", new Blob(["b"], { type: "video/webm" }));
  await family.removeWord("trinken");
  assert.equal((await Promise.all((["examples", "voices", "media"] as const).map((shelf) => family.drawer.all(shelf, first.id)))).flat().length, 0);

  await family.learn("essen", { sound: sound() }, "taught");
  const second = await family.create("Zweites");
  await family.remove(first.id);
  assert.equal(family.child.value?.id, second.id);
  for (const shelf of SHELVES.filter((name) => name !== "children")) assert.equal((await family.drawer.all(shelf, first.id)).length, 0, shelf);
  assert.ok((await family.drawer.all("words", second.id)).length > 0, "the other child keeps everything");
});

test("text of people is one line without invisible signs", () => {
  assert.equal(cleanText("  a\n\tb\u202Ec  "), "a b c");
  assert.equal(cleanText("👩‍👧 Mama"), "👩‍👧 Mama");
  assert.equal([...cleanText("ä".repeat(500))].length, 200);
});

async function full(): Promise<Family> {
  const family = await started();
  await family.saveWord({ ...family.word("trinken")!, soundsLike: "tinte", signNote: "Hand zum Mund", hidden: false });
  await family.learn("trinken", { sound: sound(7), sign: shown }, "taught");
  await family.learn("trinken", { sound: sound(8) }, "daily");
  const own = await family.addWord("Oma Inge", "menschen", "own");
  await family.setMedia("picture", own.id, new Blob([Uint8Array.of(1, 2, 3)], { type: "image/webp" }));
  await family.setMedia("voice", "trinken", new Blob([Uint8Array.of(4)], { type: "audio/wav" }));
  return family;
}

test("a backup brings everything to another device", async () => {
  const family = await full();
  const file = await sealBackup(family, PASSWORD, ROUNDS);
  const other = new Family(new MemoryDrawer());
  const child = await openBackup(other, file, PASSWORD);
  assert.equal(child.name, "Testkind");
  assert.deepEqual(other.words.value.map(({ childId: _, ...word }: { childId?: string } & object) => word), family.words.value.map(({ childId: _, ...word }: { childId?: string } & object) => word));
  const [a, b] = other.examplesOf("trinken");
  assert.deepEqual(a!.sound, sound(7));
  assert.deepEqual(a!.sign, shown);
  assert.equal(b!.origin, "daily");
  const own = other.words.value.find((word) => word.label === "Oma Inge")!;
  assert.deepEqual(new Uint8Array(await other.media("picture", own.id)!.blob.arrayBuffer()), Uint8Array.of(1, 2, 3));
  // Read a second time it is a second child; the first one is not touched.
  await openBackup(other, file, PASSWORD);
  assert.equal(other.children.value.length, 2);
});

test("a backup tells nobody anything without the password, and notices every change", async () => {
  const file = await sealBackup(await full(), PASSWORD, ROUNDS);
  const text = Buffer.from(await file.arrayBuffer()).toString("latin1");
  assert.ok(!text.includes("Testkind") && !text.includes("trinken"));
  assert.ok(!backupName(new Date(2026, 0, 2)).includes("Testkind"));
  const other = new Family(new MemoryDrawer());
  const password = (error: unknown): boolean => error instanceof BackupError && error.reason === "password";
  const format = (error: unknown): boolean => error instanceof BackupError && error.reason === "format";
  await assert.rejects(openBackup(other, file, "falsches Passwort"), password);
  await assert.rejects(openBackup(other, await quick(file, (bytes) => { bytes[bytes.length - 20]! ^= 1; }), PASSWORD), password);
  await assert.rejects(openBackup(other, await quick(file, (bytes) => { bytes[14]! ^= 1; }), PASSWORD), password, "the readable part, too");
  await assert.rejects(openBackup(other, await quick(file, (bytes) => { bytes[0] = 0; }), PASSWORD), format);
  await assert.rejects(openBackup(other, await quick(file, (bytes) => { bytes.fill(255, 9, 13); }), PASSWORD), format, "too many rounds");
  await assert.rejects(openBackup(other, new Blob(["kurz"]), PASSWORD), format);
  assert.equal(other.children.value.length, 0);
  await assert.rejects(sealBackup(await started(), "kurz"), RangeError);
});

/** A well encrypted file with content somebody else made up. */
async function forged(content: unknown): Promise<Blob> {
  const head = new Uint8Array(41);
  head.set(new TextEncoder().encode("AMYSECHO"));
  head[8] = 2;
  head[9] = ROUNDS;
  const packed = await new Response(new Blob([JSON.stringify(content)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(PASSWORD), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: head.slice(13, 29), iterations: ROUNDS }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  return new Blob([head, await crypto.subtle.encrypt({ name: "AES-GCM", iv: head.slice(29), additionalData: head }, key, packed)]);
}

test("a file with made-up content is refused as a whole", async () => {
  const good = { child: { name: "Kind", intro: "Hallo", pages: ["wichtig"], settings: {} }, words: [{ id: "a", label: "A", say: "A", picture: "", page: "wichtig", slot: 0, hidden: false, soundsLike: "", signNote: "" }], examples: [], media: [] };
  const family = new Family(new MemoryDrawer());
  await openBackup(family, await forged(good), PASSWORD);
  assert.equal(family.children.value.length, 1);
  const word = good.words[0]!;
  const bad: Record<string, unknown> = {
    nothing: null, list: [], "no words": { ...good, words: undefined }, "word twice": { ...good, words: [word, word] }, "unknown page": { ...good, words: [{ ...word, page: "x" }] },
    "path as id": { ...good, words: [{ ...word, id: "../a" }] }, "place below 0": { ...good, words: [{ ...word, slot: -1 }] },
    "example without word": { ...good, examples: [{ wordId: "b", at: 1, origin: "taught", sound: { mel: "", background: "" } }] },
    "sound of the wrong size": { ...good, examples: [{ wordId: "a", at: 1, origin: "taught", sound: { mel: "AAAA", background: "AAAA" } }] },
    "a page as picture": { ...good, media: [{ wordId: "a", kind: "picture", type: "text/html", data: "AAAA" }] },
    "a drawing with code": { ...good, media: [{ wordId: "a", kind: "picture", type: "image/svg+xml", data: "AAAA" }] },
  };
  for (const [what, content] of Object.entries(bad)) await assert.rejects(openBackup(family, await forged(content), PASSWORD), (error) => error instanceof BackupError && error.reason === "format", what);
  assert.equal(family.children.value.length, 1);
  await openBackup(family, await forged({ ...good, words: [{ ...word, picture: "https://example.com/x.png" }] }), PASSWORD);
  assert.equal(family.word("a")!.picture, "", "an address is no picture");
});

test("records have keys that belong to one child", () => {
  assert.equal(keyOf("media", { childId: "c", kind: "demo", wordId: "w", blob: new Blob() }), "c/demo/w");
});
