// The child's board and the gesture view in Chromium with the real stylesheet (card NG-73): at phone,
// landscape phone, tablet and desktop sizes neither scrolls, no button is outside the window, and no
// button of the board or the gesture view is smaller than 44 x 44 px. The profile and its gesture
// examples are synthetic; the camera is Chromium's fake device.
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { serveDist } from "../../scripts/offline-smoke.mjs";

const SIZES = [[320, 568], [360, 740], [740, 360], [768, 1024], [1280, 800]];
/** GESTURE_SHIELD_MS (1500 ms, src/board.ts): after the gesture view closes, "Gebärde" ignores presses this long. */
const AFTER_CLOSE_MS = 1700;
/** The smallest target the board and the gesture view give a child (WCAG 2.5.5 and the earlier cards). */
const MIN_TARGET = 44;

/**
 * Page scroll in both directions, visible buttons outside the window, and visible buttons of the board
 * region or the gesture view smaller than MIN_TARGET on either side. "Für Bezugspersonen" is a
 * caregiver's control, deliberately small and out of a child's way, and is not counted as a target.
 */
function measure(minTarget) {
  const page = document.documentElement;
  const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const name = (element) => (element.getAttribute("aria-label") ?? element.textContent.trim()).slice(0, 40);
  const outside = [...document.querySelectorAll("button")].filter(visible).filter((button) => {
    const box = button.getBoundingClientRect();
    return box.left < -0.5 || box.right > innerWidth + 0.5 || box.top < -0.5 || box.bottom > innerHeight + 0.5;
  }).map(name);
  const small = [...document.querySelectorAll("#board-region button, .recognise button")].filter(visible).filter((button) => {
    const box = button.getBoundingClientRect();
    return box.width < minTarget - 0.5 || box.height < minTarget - 0.5;
  }).map((button) => `${name(button)} ${Math.round(button.getBoundingClientRect().width)}x${Math.round(button.getBoundingClientRect().height)}`);
  return { scrollX: page.scrollWidth - page.clientWidth, scrollY: page.scrollHeight - page.clientHeight, outside, small };
}

test("child's board and gesture view: no scrolling, every button in the window and at least 44 px, from 320x568 to 1280x800", { timeout: 180_000 }, async () => {
  const served = await serveDist();
  let browser = null;
  try {
    // With the scrollbars a desktop shows (Playwright hides them by default) and a fake camera.
    browser = await chromium.launch({
      ignoreDefaultArgs: ["--hide-scrollbars"],
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(served.origin);
    await page.waitForFunction(() => document.querySelectorAll("#board-region button.concept").length > 0);
    // Five concepts on the board, and three synthetic examples for "Trinken" so the board offers "Gebärde".
    await page.evaluate(async () => {
      const { openIndexedDbBackend } = await import("./profiles/indexeddb-backend.js");
      const { ProfileStore } = await import("./profiles/store.js");
      const examples = await import("./recognition/examples.js");
      const store = await ProfileStore.open(await openIndexedDbBackend());
      const mia = await store.create("Mia", ["hilfe", "trinken", "pause", "mehr", "fertig"]);
      await store.setActive(mia.id);
      const hand = (x, y) => ({
        landmarks: Array.from({ length: 21 }, (_, i) => (i === 0 ? { x, y, z: 0 } : { x: x + (Math.floor((i - 1) / 4) - 2) * 0.02, y: y - (((i - 1) % 4) + 1) * 0.024, z: 0 })),
        label: "Right", score: 0.95,
      });
      const frames = Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, imageWidth: 640, imageHeight: 480, hands: [hand(0.3 + i * 0.012, 0.5)], pose: null }));
      const recording = examples.sequenceFromRecording(frames);
      if (!recording.ok) throw new Error(`synthetic recording refused: ${recording.reason}`);
      for (let k = 0; k < 3; k += 1) {
        await examples.saveExample(store, mia.id, "trinken", recording.sequence, { capturedAt: new Date(), frames: recording.frames, durationMs: recording.durationMs });
      }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#board-region")?.dataset.startup === "profile");
    await page.locator(".gesture-start").waitFor();

    const results = {};
    const states = {};
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
      results[`board ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
      // The gesture view, opened as a child does: a tap on "Gebärde".
      await page.locator(".gesture-start").click();
      await page.waitForFunction(() => {
        const state = document.querySelector(".recognise")?.dataset.state;
        return state !== undefined && state !== "starting";
      }, undefined, { timeout: 30_000 });
      states[`${width}x${height}`] = await page.evaluate(() => document.querySelector(".recognise").dataset.state);
      results[`gesture view ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
      await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
      await page.locator(".recognise").waitFor({ state: "detached" });
      await page.waitForTimeout(AFTER_CLOSE_MS);
    }
    const fits = { scrollX: 0, scrollY: 0, outside: [], small: [] };
    assert.deepEqual(results, Object.fromEntries(Object.keys(results).map((key) => [key, fits])));
    // The view was really open with the fake camera running and listening (the app's continuous view, card NG-54).
    assert.deepEqual(states, Object.fromEntries(SIZES.map(([w, h]) => [`${w}x${h}`, "listening"])));
  } finally {
    await browser?.close();
    served.server.close();
  }
});
