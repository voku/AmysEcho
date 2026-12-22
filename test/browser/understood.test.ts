/** The way the app is for: a word is taught, Echo knows it again, she taps, the device says it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { room, speak, together, WORDS } from "../made.ts";
import { microphone, newFolder, open, openFamily, readyOffline, serve, signer, start } from "./app.ts";

test("her sound is learnt, known again after a restart without internet, and said only after a tap", async () => {
  const site = await serve();
  const profile = newFolder();
  const takes = [1, 2, 3].flatMap((seed) => [room(1.6), speak(WORDS.bamu!, { seed })]);
  const first = await open(site.address, { profile, sound: microphone("teach", together(...takes)) });
  await start(first.page, "Testkind", "Erstes Wort beibringen");
  await first.page.getByRole("button", { name: "Los geht" }).click();
  await first.page.waitForFunction(() => document.querySelectorAll('.takes [data-filled="true"]').length >= 3);
  await first.page.getByRole("button", { name: "Fertig" }).click();
  await readyOffline(first.page);
  assert.deepEqual(await first.spoken(), [], "nothing was said while teaching");
  assert.deepEqual(first.trouble, []);
  await first.close();

  // The server is gone from here on.
  await site.close();
  const again = await open(site.address, { profile, sound: microphone("again", together(room(1.5), speak(WORDS.bamu!, { seed: 9, pitch: 235 }), room(6))) });
  await again.page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  const card = again.page.locator('.card[data-word="trinken"]');
  await card.waitFor();
  assert.deepEqual(await again.spoken(), [], "Echo asks before it speaks");
  await card.click();
  assert.deepEqual(await again.spoken(), ["Ich möchte etwas trinken."]);
  await again.close();

  const other = await open(site.address, { profile, sound: microphone("other", together(room(1.5), speak(WORDS.kiti!), room(6))) });
  await other.page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  // Never taught: Echo may ask about the one word it knows, but then the board has to come back and learn.
  await other.page.locator(".puzzle, .offers").first().waitFor();
  const asks = other.page.getByRole("button", { name: "Etwas anderes" });
  if (await asks.isVisible()) await asks.click();
  await other.page.locator('.tile[data-word="hilfe"]').click();
  assert.equal((await other.spoken()).length, 1);
  await openFamily(other.page);
  await other.page.getByRole("button", { name: /^Hilfe/ }).click();
  await other.page.getByText("Echo hat ein Beispiel.").waitFor();
  assert.deepEqual(other.trouble, []);
  await other.close();
});

const film = signer("trinken_var_trinken_0.mp4");
test("a sign is learnt from the camera picture alone and known again", { skip: film === null ? "the sign videos are in the history of main_old, which is not here" : false }, async () => {
  const site = await serve();
  const app = await open(site.address, { sound: microphone("quiet", room(5)), film: film! });
  await start(app.page, "Testkind", "Erstes Wort beibringen");
  await app.page.getByRole("button", { name: "Los geht" }).click();
  await app.page.waitForFunction(() => document.querySelectorAll('.takes [data-filled="true"]').length >= 2, undefined, { timeout: 45_000 });
  await app.page.getByRole("button", { name: "Fertig" }).click();
  await app.page.getByRole("button", { name: "Ausprobieren" }).click();
  await app.page.getByRole("button", { name: "Echo, hör und schau zu" }).click();
  await app.page.locator('.card[data-word="trinken"]').waitFor({ timeout: 45_000 });
  assert.deepEqual(app.trouble, []);
  await app.close();
  await site.close();
});
