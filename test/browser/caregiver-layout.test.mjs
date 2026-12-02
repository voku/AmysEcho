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
/** Card NG-69: from this width the edit and gesture groups get extra space before them. */
const GROUP_SPACE_FROM = 1000;
/** "Für Bezugspersonen" opens after a hold of HOLD_DURATION_MS (3 s, src/caregiver.ts); the wait for it is bounded by this. */
const OPEN_WAIT_MS = 15_000;

/**
 * Horizontal overflow of the caregiver region and of the page, and the visible controls that stick
 * out: of their card (a concept row or a profile card) on any edge, or of the region on the left or
 * right. The region scrolls vertically, so a control below its visible part is not out of it.
 * `checked` counts the controls measured against each kind of card, each classified by its own
 * class (a card that is neither counts as `other`), and `shown` counts the visible cards of each
 * kind. So renaming either card class in the check, or a page without rows or without profile
 * cards, cannot pass the card check by measuring nothing (finding.2026-11-29.43c4d5).
 */
function measure() {
  const region = document.querySelector(".caregiver-region");
  const page = document.documentElement;
  const area = region.getBoundingClientRect();
  const out = (inner, outer, edges) => edges.some((edge) => (edge === "left" || edge === "top" ? inner[edge] < outer[edge] - 0.5 : inner[edge] > outer[edge] + 0.5));
  const outside = [];
  const checked = { concept: 0, profile: 0, other: 0 };
  for (const control of region.querySelectorAll("button, input, select, textarea, summary")) {
    if (control.getClientRects().length === 0) continue;
    const box = control.getBoundingClientRect();
    const card = control.closest(".caregiver-concept, .caregiver-profile");
    const name = control.getAttribute("aria-label") ?? control.textContent.trim();
    if (out(box, area, ["left", "right"])) outside.push(`${name} (area)`);
    if (card === null) continue;
    const kind = card.classList.contains("caregiver-concept") ? "concept" : card.classList.contains("caregiver-profile") ? "profile" : "other";
    checked[kind] += 1;
    if (out(box, card.getBoundingClientRect(), ["left", "right", "top", "bottom"])) outside.push(`${name} (card)`);
  }
  const visible = (selector) => [...region.querySelectorAll(selector)].filter((card) => card.getClientRects().length > 0).length;
  const shown = { concept: visible(".caregiver-concept"), profile: visible(".caregiver-profile") };
  return { region: region.scrollWidth - region.clientWidth, page: page.scrollWidth - page.clientWidth, outside: [...new Set(outside)], checked, shown };
}

/**
 * The layout part of a measure() result. Fails when the card check measured no control of a card kind
 * the page shows (`required` names kinds that must be shown and measured), or measured a control
 * against a card of neither kind.
 */
function layoutOf(measured, label, required = []) {
  const { checked, shown, ...layout } = measured;
  for (const kind of ["concept", "profile"]) {
    if (required.includes(kind)) assert.ok(shown[kind] > 0, `${label}: no ${kind} card is shown`);
    if (shown[kind] > 0) assert.ok(checked[kind] > 0, `${label}: the card check measured no control of the ${shown[kind]} ${kind} card(s) shown: ${JSON.stringify(checked)}`);
  }
  assert.equal(checked.other, 0, `${label}: a control was measured against a card of neither kind`);
  return layout;
}

/** The number of lines the buttons of each concept row with grouped actions take. */
function rowLines() {
  return [...document.querySelectorAll(".caregiver-row-actions")]
    .filter((actions) => actions.querySelector("[data-group]") !== null)
    .map((actions) => new Set([...actions.children].map((button) => Math.round(button.getBoundingClientRect().top))).size);
}

/**
 * For each concept row with grouped actions (card NG-69): the largest space between two buttons of
 * one group on one line, the smallest space before the first button of the edit or gesture group
 * when it shares a line with the button before it (null when no group starts mid-line), and how far
 * "Entfernen" ends from the right edge of the row's content.
 */
function rowGroups() {
  return [...document.querySelectorAll(".caregiver-row-actions")]
    .filter((actions) => actions.querySelector("[data-group]") !== null)
    .map((actions) => {
      const buttons = [...actions.children];
      let inGroup = 0;
      let groupStart = null;
      for (let i = 1; i < buttons.length; i += 1) {
        const before = buttons[i - 1].getBoundingClientRect();
        const box = buttons[i].getBoundingClientRect();
        if (Math.round(box.top) !== Math.round(before.top)) continue;
        const space = box.left - before.right;
        const group = buttons[i].dataset.group;
        if (group === buttons[i - 1].dataset.group) inGroup = Math.max(inGroup, space);
        else if (group === "edit" || group === "gesture") groupStart = groupStart === null ? space : Math.min(groupStart, space);
      }
      const card = actions.closest(".caregiver-concept");
      const style = getComputedStyle(card);
      const contentRight = card.getBoundingClientRect().right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      const remove = buttons.find((button) => button.dataset.group === "remove");
      return { inGroup, groupStart, removeFromRight: Math.round(contentRight - remove.getBoundingClientRect().right) + 0 };
    });
}

/**
 * A page of the app with a synthetic profile (`name`, three concepts on its board) stored through the
 * app's own storage, the root text at `scale`, and the caregiver area opened as a caregiver does:
 * holding "Für Bezugspersonen". The active profile's board is open for editing.
 */
async function openArea(browser, origin, { name = "Mia", scale = 1 } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(origin);
  await page.waitForFunction(() => document.querySelectorAll("#board-region button.concept").length > 0);
  await page.evaluate(async (profileName) => {
    const { openIndexedDbBackend } = await import("./profiles/indexeddb-backend.js");
    const { ProfileStore } = await import("./profiles/store.js");
    const store = await ProfileStore.open(await openIndexedDbBackend());
    const profile = await store.create(profileName, ["hilfe", "trinken", "pause"]);
    await store.setActive(profile.id);
  }, name);
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#board-region")?.dataset.startup === "profile");
  await page.evaluate((factor) => { document.documentElement.style.fontSize = `${factor * 100}%`; }, scale);
  const box = await page.getByRole("button", { name: /Für Bezugspersonen/ }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Released once the area shows: a fixed hold left too little time to spare on a slow machine.
  await page.waitForFunction(() => {
    const region = document.querySelector(".caregiver-region");
    return region !== null && !region.hidden && region.getClientRects().length > 0;
  }, undefined, { timeout: OPEN_WAIT_MS });
  await page.mouse.up();
  await page.getByRole("button", { name: "Entfernen" }).first().waitFor();
  return page;
}

/** Card NG-68: with the scrollbars a desktop shows. Playwright hides them by default, which gave the rows about 15 px that no desktop user has. */
const LAUNCH = { ignoreDefaultArgs: ["--hide-scrollbars"] };

test("caregiver area: the profile list and a board with every row action fit at 360 to 1280 px; nothing scrolls sideways", { timeout: 120_000 }, async () => {
  const served = await serveDist();
  let browser = null;
  try {
    browser = await chromium.launch(LAUNCH);
    const page = await openArea(browser, served.origin);
    assert.ok(await page.getByRole("button", { name: "Vormachen" }).count() > 0, "a row with every action");

    const results = {};
    const lines = {};
    const groups = {};
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction((expected) => window.innerWidth === expected, width);
      results[width] = layoutOf(await page.evaluate(measure), `${width} px`, ["concept", "profile"]);
      lines[width] = await page.evaluate(rowLines);
      groups[width] = await page.evaluate(rowGroups);
    }
    assert.deepEqual(results, Object.fromEntries(WIDTHS.map((width) => [width, { region: 0, page: 0, outside: [] }])));
    // Card NG-68: the three rows with every action are one line each on a wide screen.
    for (const width of WIDTHS.filter((each) => each >= ONE_LINE_FROM)) assert.deepEqual(lines[width], [1, 1, 1], `${width} px`);
    // Card NG-69: "Entfernen" ends at the right of its row at every width; from 1000 px the edit and
    // gesture groups have clearly more space before them than buttons within a group, below that the same.
    for (const width of WIDTHS) {
      assert.deepEqual(groups[width].map((row) => row.removeFromRight), [0, 0, 0], `${width} px: Entfernen at the right`);
      for (const row of groups[width]) {
        if (row.groupStart === null) continue;
        if (width >= GROUP_SPACE_FROM) assert.ok(row.groupStart >= row.inGroup + 8, `${width} px: groups set apart (${row.groupStart} vs ${row.inGroup})`);
        else assert.ok(Math.abs(row.groupStart - row.inGroup) < 1, `${width} px: no group spacing (${row.groupStart} vs ${row.inGroup})`);
      }
    }
    assert.ok(groups[GROUP_SPACE_FROM].every((row) => row.groupStart !== null), "at 1000 px the groups share a line");
  } finally {
    await browser?.close();
    served.server.close();
  }
});

/** Card NG-70: each view of the area that takes over its body, the button that opens it, and the one that leaves it. */
const VIEWS = [
  ["Gebärde beibringen", /^Gebärde beibringen/, "Zurück"],
  ["Vormachen", /^Vormachen/, "Zurück"],
  ["Text ändern", /^Text ändern/, "Abbrechen"],
  ["Bild wählen", /^Bild wählen/, "Abbrechen"],
  ["Umbenennen", /^Umbenennen/, "Abbrechen"],
  ["Sicherung speichern", /^Sicherung speichern/, "Abbrechen"],
  ["Sicherung einspielen", /^Sicherung einspielen/, "Abbrechen"],
  ["Löschen", /^Löschen/, "Abbrechen"],
  ["Eigenen Begriff anlegen", /^Eigenen Begriff anlegen/, "Abbrechen"],
];
const VIEW_WIDTHS = [320, 360, 768, 1280];
/** A press within SHIELD_GRACE_MS (300 ms, src/caregiver.ts) after a view changed is ignored on purpose; the test waits longer before each press. */
const AFTER_SWAP_MS = 450;
const LONG_NAME = "Maximilian-Alexander von Hohenstein";

test("caregiver area: every view fits at 320 to 1280 px, at 100 % and 125 % text, with a long profile name", { timeout: 300_000 }, async () => {
  const served = await serveDist();
  let browser = null;
  try {
    browser = await chromium.launch(LAUNCH);
    const results = {};
    for (const scale of [1, 1.25]) {
      const page = await openArea(browser, served.origin, { name: LONG_NAME, scale });
      for (const [view, opener, leave] of VIEWS) {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.waitForTimeout(AFTER_SWAP_MS);
        await page.getByRole("button", { name: opener }).first().click();
        // The view is open when its way back shows (some views open inline, under their card).
        await page.getByRole("button", { name: leave, exact: true }).first().waitFor();
        const picker = { "Bild wählen": ".caregiver-picture-file", "Sicherung einspielen": ".caregiver-restore-file" }[view];
        if (picker !== undefined) {
          // Cards NG-70, NG-71: the file picker's button looks like the area's buttons, and a keyboard
          // focus (Shift+Tab, Tab onto it) shows the area's orange ring.
          await page.locator(picker).focus();
          await page.keyboard.press("Shift+Tab");
          await page.keyboard.press("Tab");
          const look = await page.evaluate((selector) => {
            const input = document.querySelector(selector);
            const button = getComputedStyle(input, "::file-selector-button");
            const own = getComputedStyle(input);
            return {
              focused: document.activeElement === input && input.matches(":focus-visible"),
              minHeight: button.minHeight, border: `${button.borderTopWidth} ${button.borderTopStyle} ${button.borderTopColor}`,
              radius: button.borderTopLeftRadius, padding: `${button.paddingTop} ${button.paddingLeft}`, weight: button.fontWeight,
              outline: `${own.outlineWidth} ${own.outlineStyle} ${own.outlineColor}`,
            };
          }, picker);
          const rem = 16 * scale;
          assert.deepEqual(look, {
            focused: true, minHeight: "44px", border: "2px solid rgb(33, 92, 118)", radius: `${0.6 * rem}px`,
            padding: `${0.5 * rem}px ${0.9 * rem}px`, weight: "600", outline: "5px solid rgb(207, 104, 30)",
          }, `${view} picker at ${scale * 100} %`);
          // A picker that cannot be used (while a picture is being saved) looks like the area's disabled buttons.
          const disabled = await page.evaluate((selector) => {
            const input = document.querySelector(selector);
            input.disabled = true;
            const button = getComputedStyle(input, "::file-selector-button");
            const look = { border: button.borderTopColor, color: button.color, cursor: button.cursor };
            input.disabled = false;
            return look;
          }, picker);
          assert.deepEqual(disabled, { border: "rgb(183, 196, 202)", color: "rgb(123, 138, 145)", cursor: "default" }, `${view} picker disabled`);
        }
        for (const width of VIEW_WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForFunction((expected) => window.innerWidth === expected, width);
          const key = `${view} ${width} px ${scale * 100} %`;
          results[key] = layoutOf(await page.evaluate(measure), key);
        }
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.waitForTimeout(AFTER_SWAP_MS);
        await page.getByRole("button", { name: leave, exact: true }).first().click();
        await page.getByRole("button", { name: "Entfernen" }).first().waitFor();
      }
      await page.close();
    }
    const fits = { region: 0, page: 0, outside: [] };
    assert.deepEqual(results, Object.fromEntries(Object.keys(results).map((key) => [key, fits])));
    assert.equal(Object.keys(results).length, VIEWS.length * VIEW_WIDTHS.length * 2);
  } finally {
    await browser?.close();
    served.server.close();
  }
});
