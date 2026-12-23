/**
 * The backup: everything of one child in one encrypted file.
 *
 * The file: "AMYSECHO" (8 bytes), version (1), rounds (4, little endian),
 * salt (16), iv (12), then AES-GCM over the gzipped JSON. The key comes from
 * the password by PBKDF2 with SHA-256. The readable part is authenticated
 * too. A lost password cannot be recovered; nothing in the file tells whose
 * it is.
 *
 * What is read from a file is checked field by field: a file is somebody
 * else's data until proven otherwise.
 */
import { BANDS } from "../ear/mel.ts";
import { LONGEST } from "../ear/net.ts";
import { PAD } from "../ear/print.ts";
import { POINTS } from "../eye/trace.ts";
import type { Change, StoredWord } from "./drawer.ts";
import { calledName, cleanText, NAME_LENGTH, newId, type Family } from "./family.ts";
import { DEFAULT_SETTINGS, type Child, type Example, type Media, type MediaKind, type Settings, type SignTrace, type SoundTrace } from "./types.ts";
import { firstWords, PAGES } from "./vocabulary.ts";

export const LEAST_PASSWORD = 8;
const ROUNDS = 600_000;
const MOST_ROUNDS = 2_000_000;
const MAGIC = new TextEncoder().encode("AMYSECHO");
const VERSION = 2;
const HEAD = 8 + 1 + 4 + 16 + 12;
/** Far more than a full vocabulary with photos and clips needs. */
const MOST_BYTES = 400_000_000;

export class BackupError extends Error {
  readonly reason: "format" | "password";
  constructor(reason: "format" | "password", message: string) { super(message); this.reason = reason; }
}
const wrong = (what: string): never => { throw new BackupError("format", what); };

export function backupName(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return `amys-echo-sicherung-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.amysecho`;
}

function toBase64(buffer: ArrayBufferView): string {
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
function fromBase64(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string") return wrong("bytes are missing");
  try {
    return Uint8Array.from(atob(value), (letter) => letter.charCodeAt(0));
  } catch {
    return wrong("bytes are not base64");
  }
}

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function through(bytes: Uint8Array<ArrayBuffer>, change: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const reader = (new Blob([bytes]).stream() as ReadableStream<Uint8Array<ArrayBuffer>>).pipeThrough(change).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST_BYTES) { void reader.cancel(); return wrong("too large"); }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export async function sealBackup(family: Family, password: string, rounds = ROUNDS): Promise<Blob> {
  const child = family.child.value;
  if (child === null || [...password.normalize("NFC")].length < LEAST_PASSWORD) throw new RangeError("a child and a password are needed");
  // Read from the storage, not from this window: another one may have taught Echo something meanwhile.
  const [words, examples, media] = await Promise.all([family.drawer.all("words", child.id), family.drawer.all("examples", child.id), family.drawer.all("media", child.id)]);
  if (words.length === 0) throw new Error("this child is gone");
  const content = {
    savedAt: Date.now(),
    child: { name: child.name, createdAt: child.createdAt, intro: child.intro, pagesOff: child.pagesOff, settings: child.settings },
    words: words.sort((a, b) => a.slot - b.slot).map(({ id, label, say, picture, page, slot, hidden, soundsLike, signNote }) => ({ id, label, say, picture, page, slot, hidden, soundsLike, signNote })),
    examples: examples.sort((a, b) => a.at - b.at).map(({ wordId, at, origin, sound, sign }) => ({
      wordId, at, origin,
      ...(sound === undefined ? {} : { sound: { mel: toBase64(sound.mel), background: toBase64(sound.background), ...(sound.pausesAt === undefined ? {} : { pausesAt: sound.pausesAt }) } }),
      ...(sign === undefined ? {} : { sign: { times: toBase64(sign.times), points: toBase64(sign.points) } }),
    })),
    media: await Promise.all(media.map(async ({ kind, wordId, blob }) => ({ kind, wordId, type: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) }))),
  };
  const head = new Uint8Array(HEAD);
  head.set(MAGIC);
  head[8] = VERSION;
  new DataView(head.buffer).setUint32(9, rounds, true);
  crypto.getRandomValues(head.subarray(13, HEAD));
  const packed = await through(new TextEncoder().encode(JSON.stringify(content)), new CompressionStream("gzip"));
  const key = await keyFrom(password, head.slice(13, 29), rounds);
  return new Blob([head, await crypto.subtle.encrypt({ name: "AES-GCM", iv: head.slice(29, HEAD), additionalData: head }, key, packed)], { type: "application/octet-stream" });
}

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Loose : wrong("an object is missing"));
const list = (value: unknown, most: number): unknown[] => (Array.isArray(value) && value.length <= most ? value : wrong("a list is missing or too long"));
const line = (value: unknown, longest: number): string => (typeof value === "string" ? cleanText(value, longest) : wrong("a text is missing"));
const number = (value: unknown, from: number, to: number): number => (typeof value === "number" && value >= from && value <= to ? value : wrong("a number is missing or out of range"));
const whole = (value: unknown, from: number, to: number): number => (Number.isInteger(value) ? number(value, from, to) : wrong("a whole number is missing"));
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T => (allowed.includes(value as T) ? value as T : wrong(`unexpected ${String(value).slice(0, 40)}`));
const wordId = (value: unknown): string => (typeof value === "string" && /^[a-z0-9-]{1,60}$/.test(value) ? value : wrong("a word has no id"));

function readSettings(value: unknown): Settings {
  const found = object(value);
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [name, standard] of Object.entries(DEFAULT_SETTINGS)) if (Object.hasOwn(found, name) && typeof found[name] === typeof standard) settings[name] = found[name];
  const read = settings as unknown as Settings;
  return { ...read, camera: read.camera === "environment" ? "environment" : "user", rate: Math.min(1.2, Math.max(0.6, read.rate)), skin: whole(read.skin, 0, 20), hair: whole(read.hair, 0, 20), voice: read.voice.slice(0, 300) };
}

function readSound(value: unknown): SoundTrace {
  const { mel, background, pausesAt } = object(value);
  const bytes = [fromBase64(mel), fromBase64(background)];
  if (bytes[0]!.length === 0 || bytes[0]!.length % (BANDS * 2) !== 0 || bytes[0]!.length > BANDS * 2 * LONGEST_FRAMES || bytes[1]!.length !== BANDS * 2) return wrong("a sound has the wrong size");
  return { v: 1, mel: new Int16Array(bytes[0]!.buffer), background: new Int16Array(bytes[1]!.buffer), ...(pausesAt === undefined ? {} : { pausesAt: whole(pausesAt, 1, bytes[0]!.length / (BANDS * 2)) }) };
}

function readSign(value: unknown): SignTrace {
  const { times, points } = object(value);
  const bytes = [fromBase64(times), fromBase64(points)];
  const looks = bytes[0]!.length / 2;
  if (!Number.isInteger(looks) || looks < 1 || looks > 1000 || bytes[1]!.length !== looks * POINTS * 4) return wrong("a sign has the wrong size");
  return { v: 1, times: new Uint16Array(bytes[0]!.buffer), points: new Int16Array(bytes[1]!.buffer) };
}

/** More than the ear takes at once cannot come from this app. */
const LONGEST_FRAMES = LONGEST - 2 * PAD;
const MEDIA_TYPES: Record<MediaKind, RegExp> = { picture: /^image\/(webp|png|jpeg)$/, voice: /^audio\/wav$/, demo: /^video\/(webm|mp4)(;[ a-z0-9=.,"]*)?$/i };

/** Everything a file says, as records of a new child. */
function read(content: unknown): { readonly child: Child; readonly changes: Change[] } {
  const root = object(content);
  const about = object(root.child);
  const id = newId();
  const child: Child = {
    id, name: line(about.name, NAME_LENGTH) || "Kind", createdAt: Date.now(), intro: line(about.intro, 600),
    pagesOff: PAGES.map((page) => page.id).filter((page) => list(about.pagesOff, 50).includes(page)), settings: readSettings(about.settings),
  };
  const words = list(root.words, 2000).map((value): StoredWord => {
    const word = object(value);
    const picture = typeof word.picture === "string" && /^(own|lib:[a-z0-9-]+)?$/.test(word.picture) ? word.picture : "";
    return {
      childId: id, id: wordId(word.id), label: line(word.label, 40) || "?", say: line(word.say, 200) || line(word.label, 40), picture, page: oneOf(word.page, PAGES.map((page) => page.id)),
      slot: whole(word.slot, 0, 2000), hidden: word.hidden === true, soundsLike: line(word.soundsLike, 80), signNote: line(word.signNote, 200),
    };
  });
  if (new Set(words.map((word) => word.id)).size !== words.length) wrong("a word is there twice");
  // The words of the app itself are there in any case, even when the old device could not store them.
  const known = new Set([...words, ...firstWords()].map((word) => word.id));
  // What belongs to no word is left out; the rest of the file is still worth having.
  const examples = list(root.examples, 40_000).map(object).filter((one) => known.has(wordId(one.wordId))).map((example): Example => {
    if (example.sound === undefined && example.sign === undefined) wrong("an example is empty");
    return {
      id: newId(), childId: id, wordId: wordId(example.wordId), at: number(example.at, 0, 1e14), origin: oneOf(example.origin, ["taught", "daily"]),
      ...(example.sound === undefined ? {} : { sound: readSound(example.sound) }), ...(example.sign === undefined ? {} : { sign: readSign(example.sign) }),
    };
  });
  const media = list(root.media, 6000).map(object).filter((one) => known.has(wordId(one.wordId))).map((one): Media => {
    const kind = oneOf(one.kind, ["picture", "voice", "demo"]);
    if (typeof one.type !== "string" || !MEDIA_TYPES[kind].test(one.type)) wrong("a file of an unexpected kind");
    return { childId: id, kind, wordId: wordId(one.wordId), blob: new Blob([fromBase64(one.data)], { type: one.type as string }) };
  });
  return {
    child: child.pagesOff.length === PAGES.length ? { ...child, pagesOff: [] } : child,
    changes: [
      ...words.map((value): Change => ({ put: "words", value })), ...examples.map((value): Change => ({ put: "examples", value })), ...media.map((value): Change => ({ put: "media", value })),
    ],
  };
}

const savedAt = (content: unknown): number => { const { savedAt: at } = object(content); return typeof at === "number" && at > 0 && at < 1e14 ? at : Date.now(); };

/** Adds the child from the file next to the children that are there; nothing is overwritten. Tells when the file was saved, too. */
export async function openBackup(family: Family, file: Blob, password: string): Promise<{ readonly child: Child; readonly savedAt: number }> {
  if (file.size < HEAD + 16 || file.size > MOST_BYTES) wrong("not a backup");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = bytes.slice(0, HEAD);
  if (MAGIC.some((byte, i) => head[i] !== byte) || head[8] !== VERSION) wrong("not a backup of this app");
  const rounds = new DataView(head.buffer).getUint32(9, true);
  // A made-up file must not keep a phone busy for minutes.
  if (rounds > MOST_ROUNDS || rounds < 1) wrong("unusual number of rounds");
  const key = await keyFrom(password, head.slice(13, 29), rounds);
  let packed: ArrayBuffer;
  try {
    packed = await crypto.subtle.decrypt({ name: "AES-GCM", iv: head.slice(29, HEAD), additionalData: head }, key, bytes.slice(HEAD));
  } catch {
    throw new BackupError("password", "wrong password or changed file");
  }
  let content: unknown;
  try {
    content = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await through(new Uint8Array(packed), new DecompressionStream("gzip"))));
  } catch (error) {
    if (error instanceof BackupError) throw error;
    return wrong("the content cannot be read");
  }
  const { child, changes } = read(content);
  const at = savedAt(content);
  const day = new Date(at).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" });
  // Two children with one name could not be told apart, and the wrong one might be deleted.
  const taken = new Set(family.children.value.map((one) => one.name));
  let { name } = child;
  for (let count = 1; taken.has(name); count += 1) {
    const mark = ` (${day}${count > 1 ? `, ${count}` : ""})`;
    name = `${[...calledName(child)].slice(0, NAME_LENGTH - mark.length).join("").trimEnd()}${mark}`;
  }
  const named = { ...child, name };
  await family.adopt(named, changes);
  return { child: named, savedAt: at };
}
