/** Starts the built app in Chromium with a made-up microphone and camera, and a voice that writes down what it is asked to say. */
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright";
import { SAMPLE_RATE } from "../../src/ear/mel.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
export const dist = join(root, "dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8" };
/** As on GitHub Pages, the app does not live at the top of its address. */
const BELOW = "/AmysEcho/";

/** What a failed test left open would keep the run from ending. What it showed says more than the step it waited for. */
const left = new Set<() => Promise<unknown>>();
const windows = new Set<BrowserContext>();
afterEach(async () => {
  for (const page of [...windows].flatMap((context) => context.pages())) {
    const text = await page.locator("body").innerText({ timeout: 2000 }).catch(() => "nothing, it does not answer");
    console.log(`The test ended while the screen said: ${text.replace(/\s*\n\s*/g, " | ")}`);
  }
  await Promise.all([...left].map((close) => close().catch(() => undefined)));
  left.clear();
});

export interface Site { readonly address: string; /** Publishes another version. A file is answered when `ready` is, which is asked with its name. */ publish(folder: string, ready?: (file: string) => Promise<unknown>): void; close(): Promise<void> }
export async function serve(folder = dist): Promise<Site> {
  let waitFor = (_file: string): Promise<unknown> => Promise.resolve();
  const server: Server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    const file = path.startsWith(BELOW) ? normalize(path.slice(BELOW.length) || "index.html") : "";
    await waitFor(file);
    try {
      if (file === "" || file.startsWith("..")) throw new Error("not here");
      const bytes = readFileSync(join(folder, file));
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "max-age=600" }).end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const close = (): Promise<void> => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  left.add(close);
  // "localhost" counts as a safe place, so that camera and service worker are allowed.
  return { address: `http://localhost:${(server.address() as AddressInfo).port}${BELOW}`, publish: (next, ready = () => Promise.resolve()) => { folder = next; waitFor = ready; }, close };
}

const scratch = mkdtempSync(join(tmpdir(), "amysecho-browser-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
export const newFolder = (): string => mkdtempSync(join(scratch, "x-"));

/** What the microphone hears: played in a circle. */
export function microphone(name: string, samples: Float32Array): string {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write("RIFF", 0); file.writeUInt32LE(36 + samples.length * 2, 4); file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(SAMPLE_RATE, 24); file.writeUInt32LE(SAMPLE_RATE * 2, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34);
  file.write("data", 36); file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2));
  const path = join(scratch, `${name}.wav`);
  writeFileSync(path, file);
  return path;
}

/** A grey wall with nobody in front of it. */
export function wall(): string {
  const [width, height] = [320, 240];
  const picture = Buffer.concat([Buffer.alloc(width * height, 130), Buffer.alloc((width * height) / 2, 128)]);
  const path = join(scratch, "wall.y4m");
  writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F15:1 Ip A1:1 C420jpeg\n`), ...Array.from({ length: 5 }, () => [Buffer.from("FRAME\n"), picture]).flat()]));
  return path;
}

/**
 * Sign videos of adults (SignDict.org) live in the history of the branch
 * main_old, stored with Git LFS. They are read for the test and never added
 * to this branch. Null where that history is not at hand.
 */
export function signer(video: string): string | null {
  const ref = process.env.DGS_REF ?? "origin/main_old";
  const path = `server/data/dgs_video_examples/${video}`;
  try {
    const pointer = execFileSync("git", ["show", `${ref}:${path}`], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
    const film = execFileSync("git", ["lfs", "smudge", "--", path], { cwd: root, input: pointer, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] });
    const out = join(scratch, `${video}.y4m`);
    writeFileSync(join(scratch, video), film);
    // Two seconds of the last picture between two rounds: she rests before she signs again.
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(scratch, video), "-vf", "scale=480:-2,fps=15,tpad=stop_mode=clone:stop_duration=1.5", "-pix_fmt", "yuv420p", out]);
    return out;
  } catch (error) {
    if (process.env.CI === "true") throw error;
    return null;
  }
}

export interface Opened { readonly context: BrowserContext; readonly page: Page; /** Everything that went wrong, and every request that left the app's own address. */ readonly trouble: string[]; spoken(): Promise<string[]>; close(): Promise<void> }
interface Options { /** Requests to this address never get an answer. */ readonly hang?: string; readonly profile?: string; readonly sound?: string; readonly film?: string; readonly size?: readonly [number, number]; readonly allow?: boolean; readonly voice?: boolean }

export async function open(address: string, { profile = newFolder(), sound, film = wall(), size = [390, 844], allow = true, voice = true, hang }: Options = {}): Promise<Opened> {
  const context = await chromium.launchPersistentContext(profile, {
    args: [
      ...(allow ? ["--use-fake-ui-for-media-stream"] : ["--deny-permission-prompts"]), "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${film}`,
      ...(sound === undefined ? [] : [`--use-file-for-fake-audio-capture=${sound}`]),
    ],
    viewport: { width: size[0], height: size[1] }, hasTouch: true, locale: "de-DE", ...(allow ? { permissions: ["camera", "microphone"] } : {}),
  });
  left.add(() => context.close());
  windows.add(context);
  context.on("close", () => windows.delete(context));
  if (hang !== undefined) await context.route(hang, () => undefined);
  await context.addInitScript((german) => {
    // A new window begins with an empty page that has no storage.
    if (location.protocol === "about:") return;
    // The machine that runs the tests has no graphics chip.
    localStorage.setItem("amysecho-eye-engine", "CPU");
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    class Utterance { text: string; lang = ""; voice = null; rate = 1; volume = 1; onstart: (() => void) | null = null; onend: (() => void) | null = null; onerror = null; constructor(text: string) { this.text = text; } }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance });
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => (german ? [{ lang: "de-DE", localService: true, name: "Test", voiceURI: "test" }] : []), cancel: () => undefined, addEventListener: () => undefined,
      speak: (one: Utterance) => { spoken.push(one.text); one.onstart?.(); setTimeout(() => one.onend?.(), 300); },
    } });
  }, voice);
  const trouble: string[] = [];
  context.on("request", (request) => { if (!request.url().startsWith(address) && !/^(blob|data):/.test(request.url())) trouble.push(`request to ${request.url()}`); });
  context.on("weberror", (error) => trouble.push(String(error.error())));
  const page = context.pages()[0] ?? await context.newPage();
  page.on("console", (message) => { if (message.type() === "error" && !/^[WIE]\d{4} |OpenGL|gl_context|Created TensorFlow Lite/.test(message.text())) trouble.push(message.text()); });
  page.setDefaultTimeout(20_000);
  await page.goto(address);
  return { context, page, trouble, spoken: () => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken), close: () => context.close() };
}

export async function start(page: Page, name: string, button: string): Promise<void> {
  await page.getByLabel("Wie heißt euer Kind?").fill(name);
  await page.getByRole("button", { name: button }).click();
}
/** The board does not take taps in its first moment, because of small hands that tap twice. */
export async function boardReady(page: Page): Promise<void> {
  await page.locator(".tile").first().waitFor();
  await page.waitForTimeout(700);
}
/** The family area opens when its button is held. */
export async function openFamily(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Für die Familie/ }).click({ delay: 1700 });
  await page.getByRole("heading", { name: "Familie" }).waitFor();
}
/** Waits for something the page has to ask for. `waitForFunction` takes the promise itself for a yes. */
export async function until(page: Page, what: string, check: () => Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 30_000; Date.now() < end; await page.waitForTimeout(100)) if (await page.evaluate(check)) return;
  throw new Error(`waited in vain until ${what}`);
}
/** The service worker has stored the whole app. */
export async function readyOffline(page: Page): Promise<void> {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await until(page, "the whole app is stored", async () => {
    const names = await caches.keys();
    const eye = names.find((name) => name.startsWith("amysecho-eye-"));
    return names.some((name) => name.startsWith("amysecho-ng-")) && eye !== undefined && (await (await caches.open(eye)).keys()).length >= 4;
  });
}
