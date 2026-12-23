/** Every screen on phones and tablets: nothing hidden, nothing too small to be hit, and a way on when something is missing. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Page } from "playwright";
import { boardReady, microphone, newFolder, open, openFamily, serve, start } from "./app.ts";
import { room, speak, together, WORDS } from "../made.ts";

const SIZES: readonly (readonly [number, number])[] = [[360, 640], [390, 844], [844, 390], [768, 1024], [1180, 820]];

/** Buttons that are too small, stick out of the page or lie under another one; and text that does not fit its button. */
async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const name = (one: Element): string => (one.getAttribute("aria-label") ?? one.textContent ?? "").trim().slice(0, 30);
    if (document.documentElement.scrollWidth > innerWidth) found.push(`the page is ${document.documentElement.scrollWidth} wide`);
    if (document.querySelector(".boot") !== null) found.push("the loading text is still there");
    const main = document.querySelector("main");
    if (main !== null && main.getBoundingClientRect().top + scrollY > 1) found.push("the screen does not begin at the top");
    // The board has twelve places, and each is large enough for a small hand.
    const tiles = [...document.querySelectorAll(".tile")].map((tile) => tile.getBoundingClientRect());
    if (tiles.some((tile) => tile.height < 68)) found.push(`a tile is only ${Math.round(Math.min(...tiles.map((tile) => tile.height)))} high`);
    for (const one of document.querySelectorAll<HTMLElement>("button, input:not([type=checkbox]):not([hidden]), select, textarea")) {
      const box = one.getBoundingClientRect();
      if (box.width === 0 || !one.checkVisibility()) continue;
      if (name(one) === "" && one.tagName === "BUTTON") found.push(`a button has no name: ${one.outerHTML.slice(0, 80)}`);
      if (box.height < 43.5 || box.width < 43.5) found.push(`${name(one)} is ${Math.round(box.width)} x ${Math.round(box.height)}`);
      if (one.tagName === "BUTTON" && one.scrollWidth > one.clientWidth + 1) found.push(`the text of ${name(one)} does not fit`);
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      // Rows that scroll may reach over the edge.
      if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) { if (one.closest(".pages, .board, .sheet, .welcome, .show") === null) found.push(`${name(one)} is out of sight`); continue; }
      const top = document.elementFromPoint(x, y);
      if (top !== null && !one.contains(top) && !top.contains(one)) found.push(`${name(one)} lies under ${top.tagName}.${top.className}`);
    }
    return found;
  });
}

test("all screens fit on phones and tablets", async () => {
  const site = await serve();
  const app = await open(site.address, { sound: microphone("silent", room(3)) });
  const { page } = app;
  const all: string[] = [];
  const look = async (where: string): Promise<void> => {
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(80);
      all.push(...(await faults(page)).map((fault) => `${where} ${width}x${height}: ${fault}`));
    }
  };
  await look("welcome");
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await page.locator(".tile").first().waitFor();
  for (const place of await page.locator(".page").all()) { await place.click(); await look(`page ${await place.textContent()}`); }
  await page.locator(".page").first().click();
  for (const word of ["mehr", "trinken"]) await page.locator(`.tile[data-word="${word}"]`).click();
  await look("message");
  await page.getByRole("button", { name: "Groß zeigen" }).click();
  await look("show");
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await page.getByRole("button", { name: "So verstehst du mich" }).click();
  await look("passport");
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await openFamily(page);
  await look("family");
  await page.getByRole("button", { name: /^Trinken/ }).click();
  await look("word");
  await page.getByRole("button", { name: "Beibringen" }).click();
  await look("teach");
  await page.getByRole("button", { name: "Los geht" }).click();
  await page.locator(".waves").waitFor();
  await look("teach, running");
  await page.getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("button", { name: "Zurück zum Wort" }).click();
  await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  await page.getByRole("button", { name: /^Einstellungen/ }).click();
  await look("settings");
  await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await page.locator(".waves").waitFor();
  await look("listening");
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "Aufhören" }).click();
  await page.locator(".tile").first().waitFor();
  assert.deepEqual(all, []);
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

test("nothing moves the tiles: not a long message, not many own words", async () => {
  const site = await serve();
  const app = await open(site.address, { size: [360, 640] });
  const { page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(page);
  const places = (): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".tile")].slice(0, 12).map((tile) => { const { x, y, width, height } = tile.getBoundingClientRect(); return [tile.dataset.word, x, y, width, height].map((value) => (typeof value === "number" ? Math.round(value) : value)).join(" "); }));
  const before = await places();
  assert.equal(before.length, 12);
  for (const word of ["trinken", "essen", "toilette", "hilfe", "mehr"]) await page.locator(`.tile[data-word="${word}"]`).click();
  assert.deepEqual(await places(), before);
  await openFamily(page);
  for (const label of ["Oma Inge", "Kindergartenfreundin", "Hund"]) {
    if (!(await page.getByLabel("Neues Wort").isVisible())) await page.getByRole("button", { name: "Neues Wort" }).click();
    await page.getByLabel("Neues Wort").fill(label);
    await page.getByLabel("Auf welcher Seite").selectOption("wichtig");
    await page.getByRole("button", { name: "Anlegen" }).click();
    await page.getByRole("heading", { name: label }).waitFor();
    await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  }
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  assert.deepEqual(await places(), before);
  // The new ones lie below, and a button leads there.
  await page.getByRole("button", { name: "Weitere Bilder" }).click();
  await page.getByRole("button", { name: "Zurück nach oben" }).waitFor();
  await page.getByRole("button", { name: "Hund" }).click();
  assert.equal((await app.spoken()).at(-1), "Hund.");
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

test("the board is never empty, and a word that is gone leaves no empty screen", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  const { page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await openFamily(page);
  await page.getByRole("button", { name: "Neues Wort" }).click();
  await page.getByLabel("Neues Wort").fill("Oma Inge");
  await page.getByLabel("Auf welcher Seite").selectOption("eigene");
  await page.getByRole("button", { name: "Anlegen" }).click();
  await page.getByRole("heading", { name: "Oma Inge" }).waitFor();
  // The same word is open in a second window.
  const second = await app.context.newPage();
  await second.goto(site.address);
  await openFamily(second);
  await second.getByLabel("Wort suchen").fill("oma");
  await second.getByRole("button", { name: /^Oma Inge/ }).click();
  await second.getByRole("heading", { name: "Oma Inge" }).waitFor();
  await page.bringToFront();
  await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await page.locator(".page").getByText("Eigene").click();
  await page.locator('.tile[data-word^="eigen-"]').waitFor();
  await openFamily(page);
  await page.getByLabel("Wort suchen").fill("oma");
  await page.getByRole("button", { name: /^Oma Inge/ }).click();
  await page.getByRole("button", { name: "Wort löschen" }).click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await page.locator('.tile[data-word="trinken"]').waitFor();
  assert.equal(await page.locator('.page[aria-current="page"]').count(), 1);
  await second.bringToFront();
  await second.getByRole("heading", { name: "Familie" }).waitFor();
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

test("three words that sound alike are offered together, and all fit", async () => {
  const site = await serve();
  const app = await open(site.address, { sound: microphone("alike", together(...[1, 2, 3].flatMap((seed) => [room(1.6), speak(WORDS.bamu!, { seed })]))) });
  const { page } = app;
  await start(page, "Testkind", "Erstes Wort beibringen");
  for (const next of [true, true, false]) {
    await page.getByRole("button", { name: "Los geht" }).click();
    await page.getByRole("button", { name: "Ausprobieren" }).waitFor({ timeout: 30_000 });
    if (next) await page.getByRole("button", { name: /^Nächstes/ }).click();
  }
  await page.getByText("sehr ähnlich wie").waitFor();
  await page.getByRole("button", { name: "Ausprobieren" }).click();
  await page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await page.locator(".offers").waitFor();
  const cards = await page.locator(".card").count();
  assert.ok(cards >= 2, `${cards} words are offered`);
  const all: string[] = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    all.push(...(await faults(page)).map((fault) => `${width}x${height}: ${fault}`));
    const cut = await page.evaluate(() => { const stage = document.querySelector(".stage")!; return [...stage.children].some((one) => one.getBoundingClientRect().top < stage.getBoundingClientRect().top || one.getBoundingClientRect().bottom > stage.getBoundingClientRect().bottom); });
    if (cut) all.push(`${width}x${height}: something of the question is cut off`);
  }
  assert.deepEqual(all, []);
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

test("without microphone, camera and voice the board still works, and says what is missing", async () => {
  const site = await serve();
  const app = await open(site.address, { allow: false, voice: false });
  const { page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await page.getByText("darf Mikrofon und Kamera nicht benutzen").waitFor();
  await page.getByRole("button", { name: "Zu den Bildern" }).click();
  await boardReady(page);
  await page.locator('.tile[data-word="hilfe"]').click();
  // No voice: her words are shown large, for the other person to read.
  await page.locator(".show-message").waitFor();
  await page.getByRole("button", { name: "Nein" }).click();
  await page.locator('.show-message[data-answer="Nein"]').waitFor();
  await app.close();
  await site.close();
});

test("the board speaks also where the networks cannot run at all", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  const { context, page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(page);
  // Older phones, and iPhones in lockdown mode. An update must not take the board away from them.
  await context.addInitScript(() => { delete (window as { WebAssembly?: unknown }).WebAssembly; });
  await page.reload();
  await boardReady(page);
  assert.equal(await page.evaluate(() => "WebAssembly" in window), false);
  await page.locator('.tile[data-word="hilfe"]').click();
  assert.equal((await app.spoken()).length, 1);
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

test("a backup is saved here and opened on a new device, before there is any child", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  const { page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await openFamily(page);
  await page.getByRole("button", { name: /^Einstellungen/ }).click();
  await page.getByRole("button", { name: "Sicherung speichern" }).click();
  await page.getByLabel(/^Passwort mindestens/).fill("nur ein Test");
  await page.getByLabel("Noch einmal").fill("nur ein Tset");
  assert.ok(await page.getByRole("button", { name: "Speichern", exact: true }).isDisabled(), "a wrong letter would lock the family out");
  await page.getByLabel("Noch einmal").fill("nur ein Test");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Speichern", exact: true }).click()]);
  await page.getByText(/^Zuletzt gespeichert: /).waitFor();
  const file = await download.path();
  assert.ok(!download.suggestedFilename().includes("Testkind"));
  assert.equal(readFileSync(file).subarray(0, 8).toString("latin1"), "AMYSECHO");
  const restore = async (at: Page, button: string): Promise<void> => {
    const [chooser] = await Promise.all([at.waitForEvent("filechooser"), at.getByRole("button", { name: button }).click()]);
    await chooser.setFiles(file);
    await at.getByLabel(/^Passwort für/).fill("falsch");
    await at.getByRole("button", { name: "Öffnen", exact: true }).click();
    await at.getByText("Das Passwort passt nicht").waitFor();
    await at.getByLabel(/^Passwort für/).fill("nur ein Test");
    await at.getByRole("button", { name: "Öffnen", exact: true }).click();
  };
  await restore(page, "Sicherung öffnen");
  await page.getByText(/^Testkind \(\d+\.\d+\.\) ist wieder da\.$/).waitFor();
  assert.deepEqual(app.trouble.filter((line) => !line.includes("Backup not opened")), []);
  const other = await open(site.address, { profile: newFolder() });
  await restore(other.page, "Ich habe schon eine Sicherung");
  await other.page.getByText("Testkind ist wieder da.").waitFor();
  await other.page.locator(".tile").first().waitFor();
  await other.close();
  await app.close();
  await site.close();
});

test("the licences can be read, also without internet", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  await start(app.page, "Testkind", "Erst mal nur die Bilder");
  await app.page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await openFamily(app.page);
  await app.page.getByRole("button", { name: /^Einstellungen/ }).click();
  const link = (await app.page.getByRole("link", { name: "Lizenzen" }).getAttribute("href"))!;
  await app.page.goto(new URL(link, site.address).href);
  await app.page.getByText("Fluent Emoji").first().waitFor();
  await app.close();
  await site.close();
});

test("the listening sign stands still for people who ask for less motion", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  await app.page.emulateMedia({ reducedMotion: "reduce" });
  await start(app.page, "Testkind", "Erst mal nur die Bilder");
  await app.page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await app.page.locator(".waves").waitFor();
  const endless = await app.page.evaluate(() => document.getAnimations().filter((one) => one.effect?.getComputedTiming().iterations === Infinity).length);
  assert.equal(endless, 0);
  await app.close();
  await site.close();
});
