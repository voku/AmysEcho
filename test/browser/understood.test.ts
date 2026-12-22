/** The way the app is for: a word is taught, Echo knows it again, she taps, the device says it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { room, speak, together, WORDS } from "../made.ts";
import { boardReady, microphone, newFolder, open, openFamily, readyOffline, serve, signer, start } from "./app.ts";

const ECHO = "Echo, hör und schau zu";

test("her sound is learnt, known again after a restart without internet, and said only after a tap", async () => {
  const site = await serve();
  const profile = newFolder();
  const takes = [1, 2, 3].flatMap((seed) => [room(1.6), speak(WORDS.bamu!, { seed })]);
  const first = await open(site.address, { profile, sound: microphone("teach", together(...takes)) });
  await start(first.page, "Testkind", "Erstes Wort beibringen");
  await first.page.getByRole("button", { name: "Los geht" }).click();
  // Three are enough: it stops by itself, or the next sentence of anybody would become an example, too.
  await first.page.getByRole("button", { name: "Ausprobieren" }).waitFor();
  assert.equal(await first.page.locator('.takes [data-filled="true"]').count(), 3);
  assert.equal(await first.page.locator(".waves").count(), 0);
  await first.page.getByText("Das reicht fürs Erste.").waitFor();
  await readyOffline(first.page);
  assert.deepEqual(await first.spoken(), [], "nothing was said while teaching");
  assert.deepEqual(first.trouble, []);
  await first.close();

  // The server is gone from here on.
  await site.close();
  // Somebody with another voice answers her before Echo does.
  const answered = together(room(1.5), speak(WORDS.bamu!, { seed: 9, pitch: 235 }), room(0.6), speak(WORDS.loa!, { pitch: 120, loud: 0.4 }), speak(WORDS.kiti!, { pitch: 120, loud: 0.4 }), room(6));
  const again = await open(site.address, { profile, sound: microphone("again", answered) });
  await again.page.getByRole("button", { name: ECHO }).click();
  const card = again.page.locator('.card[data-word="trinken"]');
  await card.waitFor();
  assert.deepEqual(await again.spoken(), [], "Echo asks before it speaks");
  const box = (await card.boundingBox())!;
  // Small hands tap twice: the second tap must not hit the tile that comes up under the finger.
  await again.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await again.page.waitForTimeout(150);
  await again.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await again.page.waitForTimeout(600);
  assert.deepEqual(await again.spoken(), ["Ich möchte etwas trinken."]);
  await openFamily(again.page);
  await again.page.getByRole("button", { name: /^Trinken/ }).click();
  await again.page.getByText("Echo hat 4 Beispiele.").waitFor();
  await again.close();

  const other = await open(site.address, { profile, sound: microphone("other", together(room(1.5), speak(WORDS.kiti!), room(6))) });
  const { page } = other;
  await page.getByRole("button", { name: ECHO }).click();
  // Never taught: the board comes back, asks, and learns from the next tap.
  await page.locator(".question").waitFor();
  await boardReady(page);
  await page.locator('.tile[data-word="hilfe"]').click();
  assert.equal((await other.spoken()).length, 1);
  await page.getByText("Gemerkt für „Hilfe“.").waitFor();
  await openFamily(page);
  await page.getByRole("button", { name: /^Hilfe/ }).click();
  await page.getByText("Echo hat ein Beispiel.").waitFor();
  assert.deepEqual(other.trouble, []);
  await other.close();
});

test("the first word can be taught while the hand tracker is still on its way", async () => {
  const site = await serve();
  const app = await open(site.address, { hang: "**/hand_landmarker.task", sound: microphone("early", together(room(1.6), speak(WORDS.bamu!))) });
  await start(app.page, "Testkind", "Erstes Wort beibringen");
  await app.page.getByRole("button", { name: "Los geht" }).click();
  await app.page.getByText("Gebärden kommen gleich dazu").waitFor();
  await app.page.locator('.takes [data-filled="true"]').first().waitFor();
  await app.close();
  await site.close();
});

test("camera and microphone are given back on other screens, and the device check goes on after the first word", async () => {
  const site = await serve();
  const app = await open(site.address, { sound: microphone("check", together(room(1.2), speak(WORDS.bamu!), room(1))) });
  const { page } = app;
  const live = (): Promise<number> => page.evaluate(() => (window as unknown as { tracks: MediaStreamTrack[] }).tracks.filter((track) => track.readyState === "live").length);
  await page.evaluate(() => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { tracks });
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (wanted) => { const stream = await real(wanted); tracks.push(...stream.getTracks()); return stream; };
  });
  await start(page, "Testkind", "Erst mal nur die Bilder");
  await boardReady(page);
  await page.getByRole("button", { name: ECHO }).click();
  await page.getByText("Sag es oder zeig es.").waitFor();
  assert.ok(await live() > 0);
  await page.getByRole("button", { name: "So verstehst du mich" }).click();
  await page.getByRole("heading", { name: "So verstehst du mich" }).waitFor();
  assert.equal(await live(), 0);
  await page.getByRole("button", { name: "Zurück zu den Bildern" }).click();
  await openFamily(page);
  await page.getByRole("button", { name: /^Einstellungen/ }).click();
  await page.getByRole("button", { name: "Prüfen" }).click();
  // The same word comes round every 2.7 seconds; the picture of the voice has to follow each time.
  for (let round = 0; round < 3; round += 1) {
    await page.locator('.waves[data-speaking="true"]').waitFor();
    await page.locator('.waves[data-speaking="false"]').waitFor();
  }
  await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  await page.getByRole("heading", { name: "Familie" }).waitFor();
  assert.equal(await live(), 0);
  // A double tap on the camera of the sign film opens one camera, and leaving closes it.
  await page.getByRole("button", { name: /^Trinken/ }).click();
  await page.getByRole("button", { name: "Gebärde vormachen" }).dblclick();
  await page.getByRole("button", { name: "Aufnehmen" }).waitFor();
  assert.equal(await live(), 1);
  await page.getByRole("button", { name: "Zurück zur Familie" }).click();
  await page.getByRole("heading", { name: "Familie" }).waitFor();
  assert.equal(await live(), 0);
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});

const film = signer("trinken_var_trinken_0.mp4");
test("a sign is learnt from the camera picture alone and known again", { skip: film === null ? "the sign videos are in the history of main_old, which is not here" : false }, async () => {
  const site = await serve();
  const app = await open(site.address, { sound: microphone("quiet", room(5)), film: film! });
  await start(app.page, "Testkind", "Erstes Wort beibringen");
  await app.page.getByRole("button", { name: "Los geht" }).click();
  await app.page.getByRole("button", { name: "Ausprobieren" }).click({ timeout: 60_000 });
  await boardReady(app.page);
  await app.page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await app.page.locator('.card[data-word="trinken"]').waitFor({ timeout: 45_000 });
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});
