// The caregiver area in Chromium with the real stylesheet (card NG-66): nothing scrolls sideways
// and no control is cut off at phone, tablet and desktop widths. A concept row with every action
// once ran past the right edge from 640 px on. The profile is synthetic.
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { serveDist } from "../../scripts/offline-smoke.mjs";

const WIDTHS = [360, 640, 900, 1000, 1280];
/** Card NG-68: from this width a concept row with every action has them on one line (default text size, desktop scrollbar); from 1000 px with the groups spaced. */
const ONE_LINE_FROM = 900;
/** "Für Bezugspersonen" opens after a hold of HOLD_DURATION_MS (3 s, src/caregiver.ts); the wait for it is bounded by this. */
const OPEN_WAIT_MS = 15_000;

/**
 * Horizontal overflow of the caregiver region and of the page, and the visible controls that stick
 * out: of their card (a concept row or a profile card) on any edge, or of the region on the left or
 * right. The region scrolls vertically, so a control below its visible part is not out of it.
 */
function measure() {
  const region = document.querySelector(".caregiver-region");
  const page = document.documentElement;
  const area = region.getBoundingClientRect();
  const out = (inner, outer, edges) => edges.some((edge) => (edge === "left" || edge === "top" ? inner[edge] < outer[edge] - 0.5 : inner[edge] > outer[edge] + 0.5));
  const outside = [];
  for (const control of region.querySelectorAll("button, input, select, textarea, summary")) {
    if (control.getClientRects().length === 0) continue;
    const box = control.getBoundingClientRect();
    const card = control.closest(".caregiver-concept, .caregiver-profile");
    const name = control.getAttribute("aria-label") ?? control.textContent.trim();
    if (out(box, area, ["left", "right"])) outside.push(`${name} (area)`);
    if (card !== null && out(box, card.getBoundingClientRect(), ["left", "right", "top", "bottom"])) outside.push(`${name} (card)`);
  }
  return { region: region.scrollWidth - region.clientWidth, page: page.scrollWidth - page.clientWidth, outside: [...new Set(outside)] };
}

/** The number of lines the buttons of each concept row with grouped actions take. */
function rowLines() {
  return [...document.querySelectorAll(".caregiver-row-actions")]
    .filter((actions) => actions.querySelector("[data-group]") !== null)
    .map((actions) => new Set([...actions.children].map((button) => Math.round(button.getBoundingClientRect().top))).size);
}

test("caregiver area: the profile list and a board with every row action fit at 360 to 1280 px; nothing scrolls sideways", { timeout: 120_000 }, async () => {
  const served = await serveDist();
  let browser = null;
  try {
    // Card NG-68: with the scrollbars a desktop shows. Playwright hides them by default, which gave the
    // rows about 15 px that no desktop user has.
    browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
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
    // Released once the area shows: a fixed hold left too little time to spare on a slow machine.
    await page.waitForFunction(() => {
      const region = document.querySelector(".caregiver-region");
      return region !== null && !region.hidden && region.getClientRects().length > 0;
    }, undefined, { timeout: OPEN_WAIT_MS });
    await page.mouse.up();
    // The active profile's board is open for editing: a row with every action is there.
    await page.getByRole("button", { name: "Entfernen" }).first().waitFor();
    assert.ok(await page.getByRole("button", { name: "Vormachen" }).count() > 0, "a row with every action");

    const results = {};
    const lines = {};
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction((expected) => window.innerWidth === expected, width);
      results[width] = await page.evaluate(measure);
      lines[width] = await page.evaluate(rowLines);
    }
    assert.deepEqual(results, Object.fromEntries(WIDTHS.map((width) => [width, { region: 0, page: 0, outside: [] }])));
    // Card NG-68: the three rows with every action are one line each on a wide screen.
    for (const width of WIDTHS.filter((each) => each >= ONE_LINE_FROM)) assert.deepEqual(lines[width], [1, 1, 1], `${width} px`);
  } finally {
    await browser?.close();
    served.server.close();
  }
});
