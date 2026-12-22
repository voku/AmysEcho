/** Every screen on phones and tablets: nothing hidden, nothing too small to be hit, and a way on when something is missing. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Page } from "playwright";
import { microphone, open, openFamily, serve, start } from "./app.ts";
import { room } from "../made.ts";

const SIZES: readonly (readonly [number, number])[] = [[360, 640], [390, 844], [844, 390], [768, 1024], [1180, 820]];

/** Buttons that are too small, stick out of the page or lie under another one; and text that does not fit its button. */
async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const name = (one: Element): string => (one.getAttribute("aria-label") ?? one.textContent ?? "").trim().slice(0, 30);
    if (document.documentElement.scrollWidth > innerWidth) found.push(`the page is ${document.documentElement.scrollWidth} wide`);
    for (const one of document.querySelectorAll<HTMLElement>("button, input:not([type=checkbox]):not([hidden]), select, textarea")) {
      const box = one.getBoundingClientRect();
      if (box.width === 0) continue;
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
  await page.getByRole("button", { name: "Aufhören" }).click();
  await page.locator(".tile").first().waitFor();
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
  await page.locator('.tile[data-word="hilfe"]').click();
  // No voice: her words are shown large, for the other person to read.
  await page.locator(".show-message").waitFor();
  await app.close();
  await site.close();
});

test("a backup is saved and opened through the screens", async () => {
  const site = await serve();
  const app = await open(site.address, {});
  const { page } = app;
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await openFamily(page);
  await page.getByRole("button", { name: /^Einstellungen/ }).click();
  await page.getByLabel(/^Passwort/).fill("nur ein Test");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Sicherung speichern" }).click()]);
  const file = await download.path();
  assert.ok(!download.suggestedFilename().includes("Testkind"));
  assert.equal(readFileSync(file).subarray(0, 8).toString("latin1"), "AMYSECHO");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Sicherung öffnen" }).click()]);
  await chooser.setFiles(file);
  await page.getByText("Testkind ist wieder da.").waitFor();
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});
