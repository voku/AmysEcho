/** A new version reaches a device that already has the app: with one reload, and never while somebody uses it. */
import assert from "node:assert/strict";
import { cpSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright";
import { boardReady, dist, newFolder, open, readyOffline, serve, start, until, type Opened, type Site } from "./app.ts";

/** The same app with another mark on its page and another name for one of its files. */
function nextVersion(mark: string): string {
  const folder = newFolder();
  cpSync(dist, folder, { recursive: true });
  const [page, worker] = [join(folder, "index.html"), join(folder, "sw.js")];
  const sum = (): string => createHash("sha256").update(readFileSync(page)).digest("hex");
  const before = sum();
  const [style] = /index-[\w-]+\.css/.exec(readFileSync(page, "utf8"))!;
  renameSync(join(folder, "assets", style), join(folder, "assets", `index-${mark}.css`));
  writeFileSync(page, readFileSync(page, "utf8").replace("<html ", `<html data-version="${mark}" `).replace(style, `index-${mark}.css`));
  const [old, version] = [readFileSync(worker, "utf8"), sum().slice(0, 12)];
  const text = old.replace(before, sum()).replace(style, `index-${mark}.css`).replace(/^const VERSION = .*;$/m, `const VERSION = "${version}";`);
  assert.ok(text.includes(sum()) && text.includes(`"${version}"`) && !text.includes(style));
  writeFileSync(worker, text);
  return folder;
}
const version = (page: Page): Promise<string | undefined> => page.evaluate(() => document.documentElement.dataset.version);
const shows = (page: Page, mark: string): Promise<unknown> => page.waitForFunction((wanted) => document.documentElement.dataset.version === wanted, mark);
const stored = (page: Page): Promise<unknown> => page.waitForFunction(() => navigator.serviceWorker.controller !== null);
const waiting = (page: Page): Promise<void> => until(page, "the new version is there", async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state === "installed");
/** Browsers do this by themselves from time to time. */
const lookForNew = (page: Page): Promise<void> => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
/** Longer than a browser needs from "take over" to the new page. */
const settled = (page: Page): Promise<void> => page.waitForTimeout(2500);
/** Something that happens when it is told to. */
function later(): { readonly come: Promise<void>; now(): void } {
  let now = (): void => undefined;
  const come = new Promise<void>((resolve) => { now = resolve; });
  return { come, now };
}
const tapHelp = (page: Page): Promise<void> => page.locator('.tile[data-word="hilfe"]').click();

test("one reload brings a new version, and the board does not flicker between two", async () => {
  const site = await serve();
  const { page, trouble, close } = await open(site.address, {});
  await stored(page);
  site.publish(nextVersion("second"));
  await page.reload();
  await shows(page, "second");
  await page.getByLabel("Wie heißt euer Kind?").waitFor();
  // While a version is being published, old and new answers can take turns.
  site.publish(nextVersion("third"));
  await lookForNew(page);
  await waiting(page);
  await settled(page);
  assert.equal(await version(page), "second", "it has just been loaded again");
  await page.reload();
  await shows(page, "third");
  assert.deepEqual(trouble, []);
  await close();
  await site.close();
});

test("a new version waits while somebody uses the app, and comes with the next reload", async () => {
  const site = await serve();
  const { page, trouble, spoken, close } = await open(site.address, {});
  await stored(page);
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(page);
  const answers = later();
  site.publish(nextVersion("second"), () => answers.come);
  await page.reload();
  // Nothing new to be seen, so somebody reloads once more while it is still being loaded.
  await boardReady(page);
  await page.reload();
  await boardReady(page);
  await tapHelp(page);
  answers.now();
  await waiting(page);
  await settled(page);
  assert.equal(await version(page), undefined);
  assert.equal((await spoken()).length, 1, "what she said is still there");
  await page.reload();
  await shows(page, "second");
  await boardReady(page);
  assert.deepEqual(trouble, []);
  await close();
  await site.close();
});

test("a tap in the moment of the switch counts", async () => {
  const site = await serve();
  const { page, spoken, close } = await open(site.address, {});
  await stored(page);
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(page);
  const answers = later();
  site.publish(nextVersion("second"), () => answers.come);
  await page.reload();
  await boardReady(page);
  await page.evaluate(() => navigator.serviceWorker.addEventListener("controllerchange", () => { document.querySelector<HTMLElement>('.tile[data-word="hilfe"]')!.click(); document.title = "tapped"; }));
  answers.now();
  await page.waitForFunction(() => document.title === "tapped");
  await settled(page);
  assert.equal(await version(page), undefined);
  assert.equal((await spoken()).length, 1);
  await close();
  await site.close();
});

/** On a device that has everything, somebody uses the app while the second version is published. It is loaded and waits. */
async function secondWaits(site: Site, first?: (page: Page) => Promise<unknown>): Promise<Opened> {
  const opened = await open(site.address, {});
  await stored(opened.page);
  // The app does this by itself, but later. A switch waits for a hand tracker that is still being loaded.
  await opened.page.evaluate(() => { navigator.serviceWorker.controller!.postMessage("fill"); });
  await readyOffline(opened.page);
  await first?.(opened.page);
  await start(opened.page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(opened.page);
  await tapHelp(opened.page);
  site.publish(nextVersion("second"));
  await lookForNew(opened.page);
  await waiting(opened.page);
  return opened;
}

test("one reload shows the newest version, although another one was waiting", async () => {
  const site = await serve();
  const { page, close } = await secondWaits(site);
  const files = later();
  site.publish(nextVersion("third"), (file) => (file === "sw.js" ? Promise.resolve() : files.come));
  await page.reload();
  await until(page, "the third version is being loaded", async () => (await navigator.serviceWorker.getRegistration())?.installing !== null);
  await settled(page);
  assert.equal(await version(page), undefined, "not the second one in between");
  files.now();
  await shows(page, "third");
  await close();
  await site.close();
});

for (const [line, never] of [["there is no internet", false], ["nobody answers", true]] as const) {
  test(`one reload shows the waiting version when ${line}`, async () => {
    const site = await serve();
    const { page, close } = await secondWaits(site);
    if (never) {
      site.publish(dist, () => new Promise(() => undefined));
      // The browser is just looking for a new version by itself, too.
      await page.evaluate(async () => { void (await navigator.serviceWorker.getRegistration())!.update(); });
    } else await site.close();
    await page.reload();
    await shows(page, "second");
    await close();
    await site.close();
  });
}

test("the waiting version comes when a newer one cannot be loaded", async () => {
  const site = await serve();
  const { page, close } = await secondWaits(site);
  // Something on the way still has an old file.
  const third = nextVersion("third");
  writeFileSync(join(third, "manifest.webmanifest"), "{}");
  site.publish(third, (file) => new Promise((resolve) => { setTimeout(resolve, file === "manifest.webmanifest" ? 500 : 0); }));
  await page.reload();
  await shows(page, "second");
  await close();
  await site.close();
});

const EYE = /eye-[0-9a-f]{12}/g;
/** The same version with another hand tracker. */
function otherHands(folder: string): string {
  const worker = join(folder, "sw.js");
  const text = readFileSync(worker, "utf8");
  renameSync(join(folder, text.match(EYE)![0]), join(folder, "eye-0123456789ab"));
  writeFileSync(worker, text.replaceAll(EYE, "eye-0123456789ab"));
  return folder;
}
for (const [which, first] of [
  ["", async (site: Site, page: Page) => { site.publish(nextVersion("first")); await page.reload(); await shows(page, "first"); }],
  // It did not write down yet that it is the one that answers.
  [", also when that is the first published version", async (_site: Site, page: Page) => { await page.evaluate(() => caches.delete("amysecho-now")); }],
] as const) {
  test(`a second window takes the newest version, and the one in use keeps its page and its files${which}`, async () => {
    const site = await serve();
    const { context, page, spoken, close } = await secondWaits(site, (opened) => first(site, opened));
    const inUse = await version(page);
    // The second one never gets its turn. Its files are newer than those of the page in use.
    site.publish(otherHands(nextVersion("third")));
    const other = await context.newPage();
    await other.goto(site.address);
    await shows(other, "third");
    await settled(page);
    assert.equal(await version(page), inUse);
    assert.equal((await spoken()).length, 1);
    // The server no longer has these files.
    const hands = readdirSync(dist).find((name) => name.match(EYE))!;
    assert.deepEqual(await page.evaluate(async (tracker) => Promise.all([document.querySelector<HTMLLinkElement>("link[rel=stylesheet]")!.href, tracker].map(async (file) => (await fetch(file, { cache: "reload" })).status)), `${hands}/hand_landmarker.task`), [200, 200]);
    await page.reload();
    await shows(page, "third");
    await close();
    await site.close();
  });
}

test("a version that is still being loaded keeps its files when another one takes over", async () => {
  const site = await serve();
  const { page, close } = await secondWaits(site);
  const files = later();
  site.publish(nextVersion("third"), (file) => (file === "sw.js" ? Promise.resolve() : files.come));
  await lookForNew(page);
  await page.evaluate(async () => { (await navigator.serviceWorker.getRegistration())!.waiting!.postMessage("take over"); });
  await until(page, "the second version has taken over", async () => { const now = await navigator.serviceWorker.getRegistration(); return now?.waiting === null && now.active?.state === "activated"; });
  files.now();
  await waiting(page);
  await site.close();
  await page.reload();
  await shows(page, "third");
  await boardReady(page);
  await close();
});

test("a new version gets in although the old one cannot start", async () => {
  const site = await serve();
  const { context, page, close } = await open(site.address, {});
  await stored(page);
  await context.addInitScript(() => { if (document.documentElement?.dataset.version === undefined) IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest; });
  await page.reload();
  await page.getByText("Einen Moment").waitFor();
  site.publish(nextVersion("second"));
  await page.reload();
  await shows(page, "second");
  await close();
  await site.close();
});

test("a device with the app from before it was rebuilt gets this one with one reload", async () => {
  const before = newFolder();
  writeFileSync(join(before, "index.html"), '<!doctype html><html lang="de"><meta charset="utf-8"><title>Alt</title><p>Die alte App</p><script src="main.js"></script></html>');
  writeFileSync(join(before, "main.js"), 'navigator.serviceWorker.register("./sw.js", { scope: "./" });');
  // As in its last version: stored files first, and nobody asks for a new version.
  writeFileSync(join(before, "sw.js"), `
    const NAME = "amysecho-ng-capture-v2-ef6074b42b82";
    addEventListener("install", (event) => event.waitUntil(caches.open(NAME).then((store) => store.addAll(["./", "./main.js"])).then(() => skipWaiting())));
    addEventListener("activate", (event) => event.waitUntil(clients.claim()));
    addEventListener("fetch", (event) => event.respondWith(caches.open(NAME).then((store) => store.match(event.request)).then((found) => found ?? fetch(event.request))));
  `);
  const site = await serve(before);
  const { page, close } = await open(site.address, {});
  await stored(page);
  await page.reload();
  await page.getByText("Die alte App").waitFor();
  site.publish(dist);
  await page.reload();
  await page.getByLabel("Wie heißt euer Kind?").waitFor();
  assert.deepEqual((await page.evaluate(() => caches.keys())).filter((name) => name.includes("capture")), []);
  await close();
  await site.close();
});
