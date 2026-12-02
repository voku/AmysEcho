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
 * Card NG-78: a synthetic right-hand movement for each concept of the test's board, as [x0, dx, y0,
 * dy] per frame (wrist at x0 + i·dx, y0 + i·dy). "trinken" and "hilfe" are the movements taught first.
 */
const MOVES = {
  trinken: [0.3, 0.012, 0.5, 0],
  hilfe: [0.6, -0.012, 0.5, 0],
  mehr: [0.45, 0, 0.4, 0.012],
  pause: [0.3, 0.012, 0.3, 0.012],
  fertig: [0.6, -0.012, 0.3, 0.012],
};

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
    // Five concepts on the board, and three synthetic examples each for "Trinken" and "Hilfe" so the
    // board offers "Gebärde" and an unknown attempt has a concept to offer that is not stacked (card NG-78).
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
      const teach = async (conceptId, move) => {
        const frames = Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, imageWidth: 640, imageHeight: 480, hands: [move(i)], pose: null }));
        const recording = examples.sequenceFromRecording(frames);
        if (!recording.ok) throw new Error(`synthetic recording refused: ${recording.reason}`);
        for (let k = 0; k < 3; k += 1) {
          await examples.saveExample(store, mia.id, conceptId, recording.sequence, { capturedAt: new Date(), frames: recording.frames, durationMs: recording.durationMs });
        }
      };
      await teach("trinken", (i) => hand(0.3 + i * 0.012, 0.5));
      await teach("hilfe", (i) => hand(0.6 - i * 0.012, 0.5));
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
    // Card NG-78: the same after a reload, with a movement for each taught concept (MOVES below).
    const installAttemptFrames = () => page.evaluate((moves) => {
      const key = "amysEchoCapture";
      const real = window[key];
      const hand = (x, y) => ({
        landmarks: Array.from({ length: 21 }, (_, i) => (i === 0 ? { x, y, z: 0 } : { x: x + (Math.floor((i - 1) / 4) - 2) * 0.02, y: y - (((i - 1) % 4) + 1) * 0.024, z: 0 })),
        label: "Right", score: 0.95,
      });
      const frames = (move) => Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, imageWidth: 640, imageHeight: 480, hands: [move(i)], pose: null }));
      window.__attemptFrames = { match: frames((i) => hand(0.3 + i * 0.012, 0.5)), other: frames((i) => hand(0.45, 0.75 - i * 0.012)) };
      for (const [conceptId, [x0, dx, y0, dy]] of Object.entries(moves)) window.__attemptFrames[conceptId] = frames((i) => hand(x0 + i * dx, y0 + i * dy));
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
    }, MOVES);
    await installAttemptFrames();
    const viewState = () => page.evaluate(() => document.querySelector(".recognise")?.dataset.state ?? null);
    const pictureHeight = () => page.evaluate(() => Math.round(document.querySelector(".recognise-preview")?.getBoundingClientRect().height ?? 0));
    const inView = (name) => page.locator(".recognise").getByRole("button", { name, exact: true });
    const pictures = {};
    /**
     * Card NG-78: whether the hands-seen row is laid out, visible and inside the view's content column,
     * and how many still tiles the view shows.
     */
    const seenAndStills = () => page.evaluate(() => {
      const row = document.querySelector(".recognise-feedback");
      const frame = document.querySelector(".recognise-main")?.getBoundingClientRect();
      const box = row?.getBoundingClientRect();
      const shown = row !== null && row.getClientRects().length > 0 && getComputedStyle(row).visibility !== "hidden" && box.height > 0
        && box.top >= frame.top - 0.5 && box.bottom <= frame.bottom + 0.5 && box.left >= frame.left - 0.5 && box.right <= frame.right + 0.5;
      return { seen: shown, stills: [...document.querySelectorAll(".recognise-taken-still")].filter((tile) => tile.getClientRects().length > 0).length };
    });
    const views = {};
    /**
     * Card NG-78 (second blind-spot review): the back camera's hands-seen words
     * (RECOGNISE_TEXT.seenBack, read from the built module) are the longest the row shows. Chromium's
     * fake device has no back camera, so they are written into the row for one measurement and put
     * back: the picture keeps MIN_PREVIEW in width and height, and the row stays in view.
     */
    const backWords = {};
    const BACK_SIZES = ["320x568", "568x320", "740x360"];
    const measureBackWords = (key) => page.evaluate(async ([minPreview, name]) => {
      const { RECOGNISE_TEXT } = await import("./recognise/recognise.js");
      const words = document.querySelector(".recognise-seen-text");
      const before = words.textContent;
      words.textContent = RECOGNISE_TEXT.seenBack;
      const frame = document.querySelector(".recognise-main").getBoundingClientRect();
      const row = document.querySelector(".recognise-feedback");
      const box = row.getBoundingClientRect();
      const preview = document.querySelector(".recognise-preview");
      const picture = preview.getClientRects().length > 0 ? preview.getBoundingClientRect() : { width: 0, height: 0 };
      const result = {
        picture: picture.width >= minPreview && picture.height >= minPreview,
        seen: row.getClientRects().length > 0 && box.top >= frame.top - 0.5 && box.bottom <= frame.bottom + 0.5 && box.left >= frame.left - 0.5 && box.right <= frame.right + 0.5,
        words: words.textContent === RECOGNISE_TEXT.seenBack,
        // Held sideways the words keep one line (cut with "…"), so their height does not depend on the
        // font: the CI runner's system-ui font wrapped them to more lines than a local run (picture 58 px).
        oneLine: window.innerHeight > 420 || (() => {
          // The words, the hand symbols and the countdown's time dots share one line of the row.
          const hand = document.querySelector(".recognise-seen-hand").getBoundingClientRect();
          const time = document.querySelector(".recognise-time");
          const same = (box) => Math.abs((box.top + box.bottom) / 2 - (hand.top + hand.bottom) / 2) < hand.height / 2;
          return same(words.getBoundingClientRect()) && (time.getClientRects().length === 0 || same(time.getBoundingClientRect()));
        })(),
        size: `${Math.round(picture.width)}x${Math.round(picture.height)}`,
      };
      words.textContent = before;
      return [name, result];
    }, [MIN_PREVIEW, key]).then(([name, result]) => { backWords[name] = result; });
    /** Every size, measured in the state the view is in now. */
    const measureSizes = async (label, state) => {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
        results[`${label} ${width}x${height}`] = await page.evaluate(measure, MIN_TARGET);
        pictures[`${label} ${width}x${height}`] = await pictureHeight();
        views[`${label} ${width}x${height}`] = await seenAndStills();
        if ((label.startsWith("attempt ") || label.startsWith("listening with a tile and candidates")) && BACK_SIZES.includes(`${width}x${height}`)) {
          await measureBackWords(`${label} ${width}x${height}`);
        }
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
      if (during) {
        // Card NG-78: a still tile takes no press, so a press shows no press look on it.
        const still = page.locator(".recognise-taken-still").first();
        const box = await still.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        // Longer than the press look's transition (.06 s), so a look that would come has come.
        await page.waitForTimeout(150);
        pressed = await still.evaluate((tile) => ({ active: tile.matches(":active"), background: getComputedStyle(tile).backgroundColor, transform: getComputedStyle(tile).transform }));
        await page.mouse.up();
        await measureSizes("attempt countdown with a tile", "countdown");
      }
      await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "recording", undefined, { timeout: 10_000 });
      if (during) await measureSizes("attempt recording with a tile", "recording");
      if (await viewState() === "recording") {
        await page.waitForTimeout(800);
        if (await viewState() === "recording") await inView("Stopp").click();
      }
      await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 10_000 });
    };
    let pressed = null;
    const shown = () => page.evaluate(() => ({
      tiles: [...document.querySelectorAll(".recognise-taken-tile")].map((tile) => `${tile.tagName.toLowerCase()}:${tile.dataset.concept}`),
      offers: [...document.querySelectorAll(".recognise-offer")].map((tile) => tile.dataset.concept),
    }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(".gesture-start").click();
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 30_000 });
    await attemptOnce("match", false);
    assert.deepEqual(await shown(), { tiles: ["button:trinken"], offers: [] }, `the matching attempt stacked its tile: ${await page.locator(".recognise .recognise-line").textContent()}`);
    // Card NG-78: a rotation into the low listening layout (no picture with tiles) while the picture
    // toggle has the focus: no redraw comes, and the focus moves to a visible control, never to the page.
    const focusOnResize = {};
    for (const [width, height] of [[568, 320], [740, 360]]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction(() => window.innerWidth === 1280);
      await page.locator(".recognise-picture").focus();
      assert.equal(await page.evaluate(() => document.activeElement?.className), "recognise-picture", "the toggle has the focus before the rotation");
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
      // Give the browser a frame or two to drop a focus it no longer lays out.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      focusOnResize[`${width}x${height}`] = await page.evaluate(() => {
        const active = document.activeElement;
        const name = (active?.getAttribute("aria-label") ?? active?.textContent ?? "").trim();
        return { name: active === document.body ? "(page)" : name, visible: active !== null && active.getClientRects().length > 0 && active.closest(".recognise") !== null };
      });
    }
    assert.deepEqual(focusOnResize, { "568x320": { name: "Gebärde", visible: true }, "740x360": { name: "Gebärde", visible: true } });
    await page.setViewportSize({ width: 1280, height: 800 });
    await measureSizes("listening with a tile", "listening");
    await page.setViewportSize({ width: 1280, height: 800 });
    await attemptOnce("other", true);
    const during = await shown();
    assert.deepEqual(during.tiles, ["button:trinken"], "the tile is a button again after the attempt");
    // Card NG-78: "trinken", stacked already, is not offered again.
    assert.deepEqual(during.offers, ["hilfe"], "the unknown attempt offers the board's candidate that is not stacked, and stacks nothing");
    assert.deepEqual(pressed, { active: true, background: "rgb(255, 255, 255)", transform: "none" }, "a pressed still tile keeps its look");
    await measureSizes("listening with a tile and candidates", "listening");
    await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
    await page.locator(".recognise").waitFor({ state: "detached" });

    // Card NG-78: an attempt with every concept of the board stacked (five, the most a child can stack
    // here): the still tiles wrap instead of widening, and the picture keeps its room held sideways.
    // The three concepts not taught so far get examples of their own movements; each attempt then
    // makes one concept's movement, so five matches stack five tiles.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(async (moves) => {
      const { openIndexedDbBackend } = await import("./profiles/indexeddb-backend.js");
      const { ProfileStore } = await import("./profiles/store.js");
      const examples = await import("./recognition/examples.js");
      const store = await ProfileStore.open(await openIndexedDbBackend());
      const active = await store.getActive();
      const hand = (x, y) => ({
        landmarks: Array.from({ length: 21 }, (_, i) => (i === 0 ? { x, y, z: 0 } : { x: x + (Math.floor((i - 1) / 4) - 2) * 0.02, y: y - (((i - 1) % 4) + 1) * 0.024, z: 0 })),
        label: "Right", score: 0.95,
      });
      for (const conceptId of ["mehr", "pause", "fertig"]) {
        const [x0, dx, y0, dy] = moves[conceptId];
        const frames = Array.from({ length: 20 }, (_, i) => ({ timestampMs: i * 100, imageWidth: 640, imageHeight: 480, hands: [hand(x0 + i * dx, y0 + i * dy)], pose: null }));
        const recording = examples.sequenceFromRecording(frames);
        if (!recording.ok) throw new Error(`synthetic recording refused: ${recording.reason}`);
        for (let k = 0; k < 3; k += 1) {
          await examples.saveExample(store, active, conceptId, recording.sequence, { capturedAt: new Date(), frames: recording.frames, durationMs: recording.durationMs });
        }
      }
    }, MOVES);
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#board-region")?.dataset.startup === "profile");
    await installAttemptFrames();
    await page.locator(".gesture-start").click();
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 30_000 });
    for (const conceptId of Object.keys(MOVES)) await attemptOnce(conceptId, false);
    assert.deepEqual((await shown()).tiles, Object.keys(MOVES).reverse().map((id) => `button:${id}`), "every concept of the board stacked, newest first");
    await page.evaluate(() => { window.__nextAttempt = "other"; });
    await page.waitForTimeout(800);
    await inView("Gebärde").click();
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "countdown");
    await measureSizes("attempt countdown with five tiles", "countdown");
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "recording", undefined, { timeout: 10_000 });
    await measureSizes("attempt recording with five tiles", "recording");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
    await page.locator(".recognise").waitFor({ state: "detached" });

    // Card NG-78 (second review): listening with several stacked tiles and several offers. The
    // "other" movement is unknown and ranks all five concepts (hilfe, trinken, mehr, pause, fertig),
    // so with 2, 3 and 4 stacked the offer lists the 3, 2 and 1 not stacked. Measured: every offer
    // and its words inside the view's content column and the window; the camera picture laid out at
    // least MIN_PREVIEW wide and high; its toggle inside the picture and the column (not cut); the
    // hands-seen row in view; the newest stacked tile in view (the row may scroll sideways for older ones).
    const offerViews = {};
    const offerLayout = () => page.evaluate((minPreview) => {
      const frame = document.querySelector(".recognise-main").getBoundingClientRect();
      const laid = (element) => element !== null && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
      const inside = (box, outer) => box.top >= outer.top - 0.5 && box.bottom <= outer.bottom + 0.5 && box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5;
      const windowBox = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
      const shown = (element) => laid(element) && inside(element.getBoundingClientRect(), frame) && inside(element.getBoundingClientRect(), windowBox);
      const offersOut = [...document.querySelectorAll(".recognise-offer")].filter((tile) => !shown(tile)).map((tile) => tile.dataset.concept);
      const hint = document.querySelector(".recognise-offering .recognise-hint");
      const preview = document.querySelector(".recognise-preview");
      const box = laid(preview) ? preview.getBoundingClientRect() : { width: 0, height: 0 };
      const toggle = document.querySelector(".recognise-picture");
      const newest = document.querySelector(".recognise-taken-tile");
      return {
        offersOut, hint: shown(hint),
        picture: box.width >= minPreview && box.height >= minPreview,
        toggle: laid(toggle) && shown(toggle) && inside(toggle.getBoundingClientRect(), box),
        newest: shown(newest),
        size: `${Math.round(box.width)}x${Math.round(box.height)}`,
      };
    }, MIN_PREVIEW);
    await page.waitForTimeout(AFTER_CLOSE_MS);
    await page.locator(".gesture-start").click();
    await page.waitForFunction(() => document.querySelector(".recognise")?.dataset.state === "listening", undefined, { timeout: 30_000 });
    const offerCases = [[["trinken", "hilfe"], ["mehr", "pause", "fertig"]], [["mehr"], ["pause", "fertig"]], [["pause"], ["fertig"]]];
    for (const [stack, offered] of offerCases) {
      for (const conceptId of stack) await attemptOnce(conceptId, false);
      await attemptOnce("other", false);
      const now = await shown();
      // "pause" and "fertig" are equally far from "other": their order is the matcher's tie-break.
      assert.deepEqual([...now.offers].sort(), [...offered].sort(), `offers with ${now.tiles.length} tiles`);
      const label = `listening with ${now.tiles.length} tiles and ${offered.length} offers`;
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height]);
        offerViews[`${label} ${width}x${height}`] = { ...(await offerLayout()), seen: (await seenAndStills()).seen };
        if (BACK_SIZES.includes(`${width}x${height}`)) await measureBackWords(`${label} ${width}x${height}`);
        assert.equal(await viewState(), "listening", `${label} ${width}x${height}: measured in another state`);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    await page.getByRole("button", { name: "Zurück zur Tafel" }).click();
    await page.locator(".recognise").waitFor({ state: "detached" });
    // Through measureSizes: 4 attempt states (countdown and recording, one and five tiles) and one offer state; here 3 offer cases; 3 sizes each.
    assert.equal(Object.keys(backWords).length, (4 + 1 + offerCases.length) * BACK_SIZES.length);
    console.log(`Card NG-78, camera picture (px) with the back camera's words: ${JSON.stringify(Object.fromEntries(Object.entries(backWords).map(([key, value]) => [key, value.size])))}`);
    assert.deepEqual(
      Object.fromEntries(Object.entries(backWords).map(([key, { size, ...rest }]) => [key, rest])),
      Object.fromEntries(Object.keys(backWords).map((key) => [key, { picture: true, seen: true, words: true, oneLine: true }])),
      `picture sizes (px) with the back camera's words: ${JSON.stringify(Object.fromEntries(Object.entries(backWords).map(([key, value]) => [key, value.size])))}`,
    );
    console.log(`Card NG-78, camera picture (px) with tiles and offers: ${JSON.stringify(Object.fromEntries(Object.entries(offerViews).map(([key, value]) => [key, value.size])))}`);
    assert.equal(Object.keys(offerViews).length, offerCases.length * SIZES.length);
    assert.deepEqual(
      Object.fromEntries(Object.entries(offerViews).map(([key, { size, ...rest }]) => [key, rest])),
      Object.fromEntries(Object.keys(offerViews).map((key) => [key, { offersOut: [], hint: true, picture: true, toggle: true, newest: true, seen: true }])),
      `picture sizes (px): ${JSON.stringify(Object.fromEntries(Object.entries(offerViews).map(([key, value]) => [key, value.size])))}`,
    );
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
    // Card NG-78 (owner decision 2026-12-01: a phone held sideways is supported): during an attempt
    // with a tile, and while an offer is shown, the camera picture has room and the hands-seen row is
    // in view at every size, 568x320 and 740x360 held sideways included; the attempt shows its still tile.
    // Card NG-78 review: also with all five concepts stacked (the most reachable with this board).
    const roomy = Object.keys(views).filter((key) => key.startsWith("attempt ") || key.startsWith("listening with a tile and candidates "));
    assert.equal(roomy.length, 5 * SIZES.length);
    const stillsOf = (key) => (key.startsWith("attempt ") ? (key.includes("five tiles") ? 5 : 1) : 0);
    assert.deepEqual(
      Object.fromEntries(roomy.map((key) => [key, { picture: pictures[key] >= MIN_PREVIEW, seen: views[key].seen, stills: key.startsWith("attempt ") ? views[key].stills : 0 }])),
      Object.fromEntries(roomy.map((key) => [key, { picture: true, seen: true, stills: stillsOf(key) }])),
      `picture heights (px): ${JSON.stringify(Object.fromEntries(roomy.map((key) => [key, pictures[key]])))}`,
    );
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
