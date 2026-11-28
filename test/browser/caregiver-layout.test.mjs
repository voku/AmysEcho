// The caregiver area in Chromium with the real stylesheet (card NG-66): nothing scrolls sideways
// and no control is cut off at phone, tablet and desktop widths. A concept row with every action
// once ran past the right edge from 640 px on. The profile is synthetic.
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { serveDist } from "../../scripts/offline-smoke.mjs";

const WIDTHS = [360, 640, 900, 1280];
/** "Für Bezugspersonen" opens after a hold of HOLD_DURATION_MS (3 s, src/caregiver.ts). */
const HOLD_MS = 3300;

/** Horizontal overflow of the caregiver region and of the page, and the visible controls whose right edge lies outside the region. */
function measure() {
  const region = document.querySelector(".caregiver-region");
  const page = document.documentElement;
  const right = region.getBoundingClientRect().right;
  const outside = [...region.querySelectorAll("button, input, select, textarea")]
    .filter((control) => control.getClientRects().length > 0 && control.getBoundingClientRect().right > right + 0.5)
    .map((control) => control.getAttribute("aria-label") ?? control.textContent.trim());
  return { region: region.scrollWidth - region.clientWidth, page: page.scrollWidth - page.clientWidth, outside: [...new Set(outside)] };
}

test("caregiver area: the profile list and a board with every row action fit at 360 to 1280 px; nothing scrolls sideways", { timeout: 120_000 }, async () => {
  const served = await serveDist();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(served.origin);
    await page.waitForFunction(() => document.querySelectorAll("#board-region button.concept").length > 0);
    // A synthetic profile with three concepts on its board, through the app's own storage.
    await page.evaluate(async () => {
      const { openIndexedDbBackend } = await import("./profiles/indexeddb-backend.js");
      const { ProfileStore } = await import("./profiles/store.js");
      const store = await ProfileStore.open(await openIndexedDbBackend());
      const mia = await store.create("Mia", ["hilfe", "trinken", "pause"]);
      await store.setActive(mia.id);
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#board-region")?.dataset.startup === "profile");

    // Opened as a caregiver does: holding "Für Bezugspersonen".
    const box = await page.getByRole("button", { name: /Für Bezugspersonen/ }).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(HOLD_MS);
    await page.mouse.up();
    // The active profile's board is open for editing: a row with every action is there.
    await page.getByRole("button", { name: "Entfernen" }).first().waitFor();
    assert.ok(await page.getByRole("button", { name: "Vormachen" }).count() > 0, "a row with every action");

    const results = {};
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction((expected) => window.innerWidth === expected, width);
      results[width] = await page.evaluate(measure);
    }
    assert.deepEqual(results, Object.fromEntries(WIDTHS.map((width) => [width, { region: 0, page: 0, outside: [] }])));
  } finally {
    await browser.close();
    served.server.close();
  }
});
