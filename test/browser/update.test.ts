/** A new version reaches a device that already has the app: with one reload, and never while somebody uses it. */
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright";
import { boardReady, dist, newFolder, open, serve, start, until } from "./app.ts";

/** The same app with another mark on its page. */
function nextVersion(mark: string): string {
  const folder = newFolder();
  cpSync(dist, folder, { recursive: true });
  const [page, worker] = [join(folder, "index.html"), join(folder, "sw.js")];
  const sum = (): string => createHash("sha256").update(readFileSync(page)).digest("hex");
  const before = sum();
  writeFileSync(page, readFileSync(page, "utf8").replace("<html ", `<html data-version="${mark}" `));
  const [old, version] = [readFileSync(worker, "utf8"), sum().slice(0, 12)];
  const text = old.replace(before, sum()).replace(/^const VERSION = .*;$/m, `const VERSION = "${version}";`);
  assert.ok(text.includes(sum()) && text.includes(`"${version}"`));
  writeFileSync(worker, text);
  return folder;
}
const version = (page: Page): Promise<string | undefined> => page.evaluate(() => document.documentElement.dataset.version);
const shows = (page: Page, mark: string): Promise<unknown> => page.waitForFunction((wanted) => document.documentElement.dataset.version === wanted, mark);
const stored = (page: Page): Promise<unknown> => page.waitForFunction(() => navigator.serviceWorker.controller !== null);

const waiting = (page: Page): Promise<void> => until(page, "the new version is there", async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state === "installed");

test("one reload brings a new version, also over a slow connection", async () => {
  const site = await serve();
  const { page, trouble, close } = await open(site.address, {});
  await stored(page);
  let publish = (): void => undefined;
  site.publish(nextVersion("second"), new Promise<void>((resolve) => { publish = resolve; }));
  await page.reload();
  await page.getByLabel("Wie heißt euer Kind?").waitFor();
  // Half a minute later it has been loaded, and still nobody has tapped.
  await page.evaluate(() => { performance.now = () => 30_000; });
  publish();
  await shows(page, "second");
  await page.getByLabel("Wie heißt euer Kind?").waitFor();
  // While a version is being published, old and new answers can take turns. The page does not go back and forth with them.
  site.publish(nextVersion("third"));
  await page.reload();
  await waiting(page);
  await page.waitForTimeout(1000);
  assert.equal(await version(page), "second");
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
  let publish = (): void => undefined;
  site.publish(nextVersion("second"), new Promise<void>((resolve) => { publish = resolve; }));
  await page.reload();
  await boardReady(page);
  await page.locator('.tile[data-word="hilfe"]').click();
  publish();
  await waiting(page);
  await page.waitForTimeout(1000);
  assert.equal(await version(page), undefined);
  assert.equal((await spoken()).length, 1, "what she said is still there");
  await page.reload();
  await shows(page, "second");
  await boardReady(page);
  assert.deepEqual(trouble, []);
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
