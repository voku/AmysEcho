// The child's board and the gesture view in Chromium with the real stylesheet (card NG-73): at phone,
// landscape phone, tablet and desktop sizes neither scrolls, no button is outside the window, and no
// button of the board or the gesture view is smaller than 44 x 44 px. The profile and its gesture
// examples are synthetic; the camera is Chromium's fake device.
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { serveDist } from "../../scripts/offline-smoke.mjs";

const SIZES = [[320, 568], [360, 740], [568, 320], [740, 360], [768, 1024], [1280, 800]];
/** GESTURE_SHIELD_MS (1500 ms, src/board.ts): after the gesture view closes, "Gebärde" ignores presses this long. */
const AFTER_CLOSE_MS = 1700;
/** The smallest target the board and the gesture view give a child (WCAG 2.5.5 and the earlier cards). */
const MIN_TARGET = 44;
/** Card NG-73: the listening gesture view's camera picture is at least this high (a squeezed view once left it 0 px). */
const MIN_PREVIEW = 60;

/**
 * Page scroll in both directions, visible buttons outside the window, and visible buttons of the board
 * region or the gesture view smaller than MIN_TARGET on either side. "Für Bezugspersonen" is a
 * caregiver's control in its own row outside the board region (#caregiver-entry), so it is not counted
 * as a child's target; it is still checked for lying outside the window.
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
  // Card NG-73: a part that scrolls inside itself (the board, the gesture view's rows) hides words from
  // a child who cannot know to scroll. Any scroll container of the board region whose content is
  // larger than its box counts, with how much it hides.
  const inner = [...document.querySelectorAll("#board-region *")].filter(visible).flatMap((element) => {
    const style = getComputedStyle(element);
    const scrolls = (value) => value === "auto" || value === "scroll";
    const hidden = [];
    if (scrolls(style.overflowY) && element.scrollHeight - element.clientHeight > 1) hidden.push(`${element.className} y ${element.scrollHeight - element.clientHeight}`);
    if (scrolls(style.overflowX) && element.scrollWidth - element.clientWidth > 1) hidden.push(`${element.className} x ${element.scrollWidth - element.clientWidth}`);
    return hidden;
  });
  // Card NG-77: the view's content column hides what does not fit (overflow: hidden) instead of
  // scrolling, so a button can be cut while it is inside the window; a first build cut an offer so.
  // The still tiles of an attempt, the offers' words and the line count too: a child reads them.
  const cut = [...document.querySelectorAll(".recognise-main button, .recognise-main .recognise-taken-still, .recognise-main .recognise-hint, .recognise-main .recognise-line")].filter(visible).filter((button) => {
    const box = button.getBoundingClientRect();
    const frame = button.closest(".recognise-main").getBoundingClientRect();
    return box.top < frame.top - 0.5 || box.bottom > frame.bottom + 0.5 || box.left < frame.left - 0.5 || box.right > frame.right + 0.5;
  }).map((button) => {
    const box = button.getBoundingClientRect();
    const frame = button.closest(".recognise-main").getBoundingClientRect();
    const by = Math.round(Math.max(frame.top - box.top, box.bottom - frame.bottom, frame.left - box.left, box.right - frame.right));
    return `${name(button)} by ${by} px`;
  });
  return { scrollX: page.scrollWidth - page.clientWidth, scrollY: page.scrollHeight - page.clientHeight, inner, outside, small, cut };
}

test("child's board and gesture view: nothing scrolls, also not inside the board, every button in the window and at least 44 px, from 320x568 to 1280x800", { timeout: 300_000 }, async () => {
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
    const fill = {};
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
      // Card NG-73: the gesture view takes the board region's height, and its camera picture has room.
      fill[`${width}x${height}`] = await page.evaluate(() => {
        const region = document.querySelector("#board-region").getBoundingClientRect();
        const view = document.querySelector(".recognise").getBoundingClientRect();
        const preview = document.querySelector(".recognise-preview")?.getBoundingClientRect();
        return { share: Math.round((view.height / region.height) * 100) / 100, preview: preview === undefined ? 0 : Math.round(preview.height) };
      });
      results[`gesture view ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
      await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
      await page.locator(".recognise").waitFor({ state: "detached" });
      await page.waitForTimeout(AFTER_CLOSE_MS);
    }
    // Card NG-77: the view with stacked tiles through the attempt flow, and with the candidates of an
    // unknown attempt. Chromium's fake camera shows no hand, so the capture session's recorded frames
    // are replaced by synthetic hands (a movement like the examples of "Trinken", or one that matches
    // nothing); the camera, the tracker, the controller, the matcher and the view stay the app's own.
    await page.evaluate(() => {
      const key = "amysEchoCapture";
      const real = window[key];
      const hand = (x, y) => ({
        landmarks: Array.from({ length: 21 }, (_, i) => (i === 0 ? { x, y, z: 0 } : { x: x + (Math.floor((i - 1) / 4) - 2) * 0.02, y: y - (((i - 1) % 4) + 1) * 0.024, z: 0 })),
        label: "Right", score: 0.95,
      });
      const frames = (move) => Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, imageWidth: 640, imageHeight: 480, hands: [move(i)], pose: null }));
      window.__attemptFrames = { match: frames((i) => hand(0.3 + i * 0.012, 0.5)), other: frames((i) => hand(0.45, 0.75 - i * 0.012)) };
      window.__nextAttempt = "match";
      // The capture module defines the bridge read-only (configurable): replace it the same way.
      Object.defineProperty(window, key, { configurable: true, value: {
        ...real,
        async start(host, options) {
          const answer = await real.start(host, options);
          if (answer.ok) {
            const session = answer.session;
            const stop = session.stopRecording;
            session.stopRecording = () => {
              stop.call(session);
              return window.__attemptFrames[window.__nextAttempt];
            };
          }
          return answer;
        },
      } });
    });
    const viewState = () => page.evaluate(() => document.querySelector(".recognise")?.dataset.state ?? null);
    const pictureHeight = () => page.evaluate(() => Math.round(document.querySelector(".recognise-preview")?.getBoundingClientRect().height ?? 0));
    const inView = (name) => page.locator(".recognise").getByRole("button", { name, exact: true });
    const pictures = {};
    /** Every size, measured in the state the view is in now. */
    const measureSizes = async (label, state) => {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
        results[`${label} ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
        pictures[`${label} ${width}x${height}`] = await pictureHeight();
        // The label holds only while the view is still in that state (a slow run must not mislabel).
        assert.equal(await viewState(), state, `${label} ${width}x${height}: measured in another state`);
      }
    };
    /** One attempt from listening: "Gebärde" after the guard, the countdown, "Stopp" after the guard; `during` measures the countdown and the recording. */
    const attemptOnce = async (frames, during) => {
      await page.evaluate((name) => { window.__nextAttempt = name; }, frames);
      await page.waitForTimeout(800);
      await inView("Gebärde").click();
      await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "countdown");
      if (during) await measureSizes("attempt countdown with a tile", "countdown");
      await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "recording", undefined, { timeout: 10_000 });
      if (during) await measureSizes("attempt recording with a tile", "recording");
      if (await viewState() === "recording") {
        await page.waitForTimeout(800);
        if (await viewState() === "recording") await inView("Stopp").click();
      }
      await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 10_000 });
    };
    const shown = () => page.evaluate(() => ({
      tiles: [...document.querySelectorAll(".recognise-taken-tile")].map((tile) => `${tile.tagName.toLowerCase()}:${tile.dataset.concept}`),
      offers: [...document.querySelectorAll(".recognise-offer")].map((tile) => tile.dataset.concept),
    }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(".gesture-start").click();
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 30_000 });
    await attemptOnce("match", false);
    assert.deepEqual(await shown(), { tiles: ["button:trinken"], offers: [] }, `the matching attempt stacked its tile: ${await page.locator(".recognise .recognise-line").textContent()}`);
    await measureSizes("listening with a tile", "listening");
    await page.setViewportSize({ width: 1280, height: 800 });
    await attemptOnce("other", true);
    const during = await shown();
    assert.deepEqual(during.tiles, ["button:trinken"], "the tile is a button again after the attempt");
    assert.deepEqual(during.offers, ["trinken"], "the unknown attempt offers the board's candidate and stacks nothing");
    await measureSizes("listening with a tile and candidates", "listening");
    await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
    await page.locator(".recognise").waitFor({ state: "detached" });
    console.log(`Card NG-77, camera picture height (px) with tiles: ${JSON.stringify(pictures)}`);

    // Card NG-74: the same board with a notice line above it (a stored picture that cannot be read
    // makes the board say "Nicht alle Begriffe dieser Tafel konnten so geladen werden …").
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(async () => {
      const { openIndexedDbBackend } = await import("./profiles/indexeddb-backend.js");
      const { ProfileStore } = await import("./profiles/store.js");
      const store = await ProfileStore.open(await openIndexedDbBackend());
      await store.data(await store.getActive()).set("symbol.pause", { damaged: true });
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#board-region")?.dataset.startup === "profile");
    await page.locator(".board-notice", { hasText: "Nicht alle Begriffe" }).waitFor();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
      results[`board with a notice ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
    }
    const fits = { scrollX: 0, scrollY: 0, inner: [], outside: [], small: [], cut: [] };
    assert.deepEqual(results, Object.fromEntries(Object.keys(results).map((key) => [key, fits])));
    // The view was really open with the fake camera running and listening (the app's continuous view, card NG-54).
    assert.deepEqual(states, Object.fromEntries(SIZES.map(([w, h]) => [`${w}x${h}`, "listening"])));
    for (const [size, { share, preview }] of Object.entries(fill)) {
      assert.ok(share >= 0.9, `${size}: the gesture view fills the board region (${share})`);
      assert.ok(preview >= MIN_PREVIEW, `${size}: the camera picture has room (${preview} px)`);
    }
  } finally {
    await browser?.close();
    served.server.close();
  }
});
