import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SignCutter } from "../src/eye/cutter.ts";
import { HandNet } from "../src/eye/hand-net.ts";
import { HandFollower, type Seen, type SeenHand } from "../src/eye/hands.ts";
import { shownPrint, signDistance, signPrint } from "../src/eye/print.ts";
import { fromTrace, HAND_POINTS, toTrace, type Look, type Point } from "../src/eye/trace.ts";
import { body, hand, modelFile, sign, SIGNS } from "./made.ts";

const reference = JSON.parse(readFileSync(new URL("reference.json", import.meta.url), "utf8")) as { hands: number[][] };
const net = new HandNet(modelFile("hand.bin"));
const cutAll = (looks: readonly Look[], cutter = new SignCutter()): Look[][] => looks.flatMap((look) => { const found = cutter.push(look); return found === null ? [] : [found]; });
const cutOne = (looks: readonly Look[]): Look[] => { const found = cutAll(looks); assert.equal(found.length, 1, `one sign, not ${found.length}`); return found[0]!; };

test("hand shapes are the numbers of the original network", () => {
  [hand([0.4, 0.6]), hand([0.4, 0.6], { curl: 1 })].forEach((points, k) => {
    const shape = net.shape(points);
    reference.hands[k]!.forEach((value, i) => assert.ok(Math.abs(shape[i]! - value) < 0.02, `${k}/${i}: ${shape[i]} instead of ${value}`));
  });
});

test("a sign is stored in whole numbers and comes back", () => {
  const looks: Look[] = [
    { at: 5000, left: null, right: hand([0.5, 0.5]), body: body() },
    { at: 5040, left: hand([0.8, 1.2], { side: -1 }), right: null, body: null },
  ];
  const back = fromTrace(toTrace(looks));
  assert.deepEqual(back.map((look) => look.at), [0, 40]);
  assert.equal(back[0]!.left, null);
  assert.equal(back[1]!.body, null);
  back[0]!.right!.forEach(([x, y], i) => { const [a, b] = looks[0]!.right![i]!; assert.ok(Math.abs(x - a) < 0.001 && Math.abs(y - b) < 0.001); });
  assert.equal(back[0]!.body!.filter((point) => point !== null).length, 3);
});

test("signs are cut out of the running camera at any speed of the camera", () => {
  for (const fps of [8, 12, 15, 25, 30]) {
    for (const [name, move] of Object.entries(SIGNS)) {
      const found = cutAll(sign(move, { fps }));
      assert.equal(found.length, 1, `${name} at ${fps} pictures a second`);
      const length = found[0]!.at(-1)!.at - found[0]![0]!.at;
      assert.ok(length > 1000 && length < 2300, `${name} at ${fps}: ${length} ms`);
    }
  }
});

test("a sign that is held ends there, and the hand that sinks afterwards is no second sign", () => {
  for (const fps of [10, 25]) assert.equal(cutAll(sign(SIGNS.mouth!, { fps, stay: 1600 })).length, 1);
});

test("resting hands, a nose that itches a little and an empty picture are no sign", () => {
  const still: Look[] = Array.from({ length: 200 }, (_, i) => ({ at: i * 40, left: null, right: hand([0.5 + Math.sin(i) * 0.002, 0.9]), body: body() }));
  assert.equal(cutAll(still).length, 0);
  const twitch = still.map((look, i) => (i > 50 && i < 56 ? { ...look, right: hand([0.53, 0.9]) } : look));
  assert.equal(cutAll(twitch).length, 0);
  assert.equal(cutAll(still.map((look) => ({ ...look, right: null }))).length, 0);
});

test("hands that rest while the shoulders are seen late are no sign", () => {
  // The tracker looks for the body in every fifth picture only, and the first ones have none.
  for (const late of [1, 4, 9]) {
    const still: Look[] = Array.from({ length: 150 }, (_, i) => ({ at: 1000 + i * 40, left: hand([0.8, 0.95], { side: -1 }), right: hand([0.5, 0.95]), body: i < late ? null : body() }));
    assert.equal(cutAll(still).length, 0, `body after ${late} pictures`);
  }
});

test("a sign that is still going on when the pictures stop can be finished", () => {
  const cutter = new SignCutter();
  const looks = sign(SIGNS.wave!);
  assert.equal(cutAll(looks.slice(0, Math.round(looks.length * 0.6)), cutter).length, 0);
  assert.ok(cutter.moving);
  assert.ok((cutter.finish()?.length ?? 0) > 5);
  assert.ok(!cutter.moving);
});

test("a second hand that only rests in the picture does not change the sign", () => {
  const examples = Object.fromEntries(Object.entries(SIGNS).map(([name, move]) => [name, shownPrint(toTrace(cutOne(sign(move))), net)]));
  for (const [name, move] of Object.entries(SIGNS)) {
    const looks = cutOne(sign(move, { seed: 4 }).map((look) => ({ ...look, left: look.left ?? hand([0.86, 0.93], { side: -1 }) })));
    const attempt = signPrint(toTrace(looks), net);
    const distances = Object.entries(examples).map(([other, example]) => ({ other, distance: signDistance(attempt, example) })).sort((a, b) => a.distance - b.distance);
    assert.equal(distances[0]!.other, name, JSON.stringify(distances));
  }
});

test("a sign counts although the tracker loses the hand on its way up and down", () => {
  // Real trackers find a fast hand in two of three pictures at best.
  const middle = (looks: readonly Look[], lost: (i: number) => boolean): Look[] => {
    const wrist = (look: Look): number => look.right?.[0]![1] ?? 2;
    const [highest, lowest] = [Math.min(...looks.map(wrist)), looks.find((look) => look.right !== null)!.right![0]![1]];
    return looks.map((look, i) => (wrist(look) > highest + 0.15 && wrist(look) < lowest - 0.02 && lost(i) ? { ...look, right: null } : look));
  };
  for (const fps of [7, 10, 15, 25, 30, 60]) {
    for (const [name, move] of Object.entries(SIGNS)) {
      const looks = sign(move, { fps, stay: 700 });
      for (const [how, lost] of Object.entries({ always: (_: number) => true, ...Object.fromEntries([0, 1, 2].map((k) => [`every third, ${k}`, (i: number) => i % 3 === k])) })) {
        const always = looks.map((look, i) => (lost(i) && how !== "always" ? { ...look, right: null } : look));
        if (fps >= 10) assert.equal(cutAll(always).length, 1, `${name} at ${fps} pictures a second, lost the whole time: ${how}`);
        const resting = middle(looks, lost).map((look) => ({ ...look, left: hand([0.86, 0.93], { side: -1 }) }));
        assert.equal(cutAll(middle(looks, lost)).length, 1, `${name} at ${fps} pictures a second, lost: ${how}`);
        assert.equal(cutAll(resting).length, 1, `${name} at ${fps} pictures a second, lost: ${how}, the other hand rests`);
      }
    }
  }
});

test("a hand that is first seen in front of her chest came up for a sign", () => {
  // Only the end of the way up is seen, and nothing of the way down.
  const looks: Look[] = Array.from({ length: 60 }, (_, i) => ({ at: i * 100, left: null, right: i >= 20 && i < 32 ? hand([0.55, i === 20 ? 0.62 : 0.55]) : null, body: body() }));
  assert.equal(cutAll(looks).length, 1);
  const chest = (from: number, until: number, place: (i: number) => Point): Look[] => looks.map((look, i) => ({ ...look, right: i >= from && i < until ? hand(place(i)) : null }));
  assert.equal(cutAll(chest(0, 60, (i) => [0.55, i < 2 ? 0.63 : 0.52])).length, 0, "it was there from the beginning");
  assert.equal(cutAll(chest(20, 26, (i) => [0.55, i < 22 ? 1.07 : 1])).length, 0, "it was found late in her lap");
  const stays = chest(20, 60, (i) => [0.55 + (i % 2) * 0.01, 0.62]);
  for (const every of [40, 100]) assert.equal(cutAll(stays.map((look, i) => ({ ...look, at: i * every }))).length, 0, `it was found late at her chest and stays there, every ${every} ms`);
});

test("a resting hand that the tracker loses and finds again is no sign, in her lap, at her chest or at her mouth", () => {
  for (const height of [0.95, 0.65, 0.4]) {
    for (const every of [40, 140]) {
      for (const [seen, lost] of [[1, 1], [2, 3], [10, 12], [50, 23], [4, 30]] as const) {
        const looks: Look[] = Array.from({ length: 300 }, (_, i) => ({ at: i * every, left: null, right: i % (seen + lost) < seen ? hand([0.55 + Math.sin(i) * 0.004, height + Math.cos(i * 3) * 0.004]) : null, body: body() }));
        assert.equal(cutAll(looks).length, 0, `at ${height}, ${seen} pictures with and ${lost} without, every ${every} ms`);
      }
    }
  }
  const still = Array.from({ length: 200 }, (_, i): Look => ({ at: i * 40 + (i > 80 ? 900 : 0), left: null, right: hand([0.55, 0.6]), body: body() }));
  assert.equal(cutAll(still).length, 0, "the camera stopped for a moment");
});

test("a sign that is held stays one sign when the tracker loses the hand meanwhile", () => {
  for (const fps of [7, 10, 15, 25]) {
    for (const [from, to] of [[2800, 3700], [3000, 4400], [3800, 4830]] as const) {
      const looks = sign(SIGNS.mouth!, { fps, stay: 2500 }).map((look) => (look.at > from && look.at < to ? { ...look, right: null } : look));
      assert.equal(cutAll(looks).length, 1, `lost from ${from} to ${to}, ${fps} pictures a second`);
    }
  }
});

/** One hand on its way up to `top` at 1 s, held there, and down again. */
const held = (fps: number, { from = [0.5, 0.95], top = [0.6, 0.4], stay = 1200, late = 0 }: { from?: Point; top?: Point; stay?: number; /** When the first picture is taken. */ late?: number } = {}): { at: number; place: Point }[] => {
  const share = (t: number): number => { const s = Math.min(1, Math.max(0, t / 400)); return s * s * (3 - 2 * s); };
  return Array.from({ length: Math.round((3800 + stay) * fps / 1000) }, (_, i) => {
    const at = late + i * 1000 / fps;
    const up = share(at - 1000) - share(at - 1400 - stay);
    return { at, place: [from[0] + (top[0] - from[0]) * up, from[1] + (top[1] - from[1]) * up] };
  });
};
const RATES = [7, 10, 15, 25, 30];

test("one wrong name at the top neither hides a held sign nor makes two of it", () => {
  for (const fps of RATES) {
    for (const lostFrom of [0.85, 0.7]) {
      let named = false;
      const looks = held(fps).map(({ at, place }): Look => {
        if (place[1] > 0.42 && place[1] < lostFrom) return { at, left: null, right: null, body: body() };
        const wrong = place[1] <= 0.42 && !named;
        named ||= wrong;
        return { at, left: wrong ? hand(place) : null, right: wrong ? null : hand(place), body: body() };
      });
      assert.equal(cutAll(looks).length, 1, `${fps} pictures a second, lost from ${lostFrom}`);
    }
  }
});

test("a held sign counts when the hand was lost before its way up and is found again at the top", () => {
  for (const fps of RATES) {
    for (const since of [400, 700]) {
      const looks = held(fps).map(({ at, place }): Look => ({ at, left: null, right: at > since && at < 1400 ? null : hand(place), body: body() }));
      assert.equal(cutAll(looks).length, 1, `${fps} pictures a second, lost since ${since} ms`);
    }
  }
});

test("a hand that is reported twice in one picture stays one hand", () => {
  for (const fps of RATES) {
    for (const when of [1200, 2800]) {
      const twice = Math.round(when * fps / 1000);
      const looks = held(fps).map(({ at, place }, i): Look => ({ at, left: i === twice ? hand([place[0] + 0.01, place[1] + 0.03]) : null, right: hand(place), body: body() }));
      assert.equal(cutAll(looks).length, 1, `${fps} pictures a second, twice at ${when} ms`);
    }
  }
});

test("a hand that sinks after a held sign and is lost on its way is no second sign", () => {
  for (const fps of RATES) {
    for (const late of [0, 20, 40, 60, 80]) {
      for (const lostFrom of [0.55, 0.6, 0.7]) {
        const looks = held(fps, { stay: 1500, late }).map(({ at, place }): Look => ({ at, left: null, right: at > 2900 && place[1] > lostFrom ? null : hand(place), body: body() }));
        assert.equal(cutAll(looks).length, 1, `${fps} pictures a second, ${late} ms later, lost from ${lostFrom}`);
      }
    }
  }
});

test("a single wrong picture of a resting hand is no sign", () => {
  for (const fps of [5, ...RATES]) {
    const wrong: Record<string, readonly Point[]> = { place: hand([0.7, 0.75]), shape: hand([0.5, 0.95], { curl: 1 }) };
    for (const [what, points] of Object.entries(wrong)) {
      for (const lost of [0, 1]) {
        const at = Math.round(3 * fps);
        const looks = Array.from({ length: 6 * fps }, (_, i): Look => ({ at: i * 1000 / fps, left: null, right: i === at ? points : i < at && i >= at - lost ? null : hand([0.5, 0.95]), body: body() }));
        assert.equal(cutAll(looks).length, 0, `${what}, ${fps} pictures a second, ${lost} lost before`);
      }
    }
  }
});

test("two resting hands that are found one after the other are no sign, nor one that is found beside its place", () => {
  for (const fps of RATES) {
    for (const gap of [0, 300, 1000, 2500]) {
      const later = (left: readonly Point[] | null, right: readonly Point[] | null): Look[] => Array.from({ length: 7 * fps }, (_, i): Look => {
        const at = i * 1000 / fps;
        return { at, left: at >= 2000 + gap ? left : null, right: at < 2000 ? hand([0.54, 0.95]) : at >= 2000 + gap ? right : null, body: body() };
      });
      assert.equal(cutAll(later(hand([0.78, 0.95], { side: -1 }), null)).length, 0, `the other hand after ${gap} ms, ${fps} pictures a second`);
      if (gap > 0) assert.equal(cutAll(later(null, hand([0.68, 0.95]))).length, 0, `the same hand after ${gap} ms, ${fps} pictures a second`);
    }
  }
});

test("hands that stay on the table while she leans over are no sign", () => {
  for (const fps of [5, 8, 12, 15, 25]) {
    for (const lasts of [600, 1500]) {
      for (let first = 0; first < 5; first += 1) {
        // As in the app, her shoulders are looked for in every fifth picture only.
        let middle = 0.66;
        const looks = Array.from({ length: 8 * fps }, (_, i): Look => {
          const at = i * 1000 / fps;
          if (i % 5 === first || i === 0) middle = 0.66 - 0.16 * Math.min(1, Math.max(0, (at - 4000) / lasts));
          return { at, left: hand([0.82, 0.95], { side: -1 }), right: hand([0.5, 0.95]), body: body([middle, 0.55]) };
        });
        assert.equal(cutAll(looks).length, 0, `in ${lasts} ms, ${fps} pictures a second, shoulders from picture ${first}`);
      }
    }
  }
});

test("a hand that goes over to the resting other one makes a sign", () => {
  for (const fps of RATES) {
    const looks = held(fps, { from: [0.56, 0.95], top: [0.75, 0.94], stay: 300 }).map(({ at, place }): Look => ({ at, left: hand([0.77, 0.95], { side: -1 }), right: hand(place), body: body() }));
    assert.ok(cutAll(looks).length > 0, `${fps} pictures a second`);
  }
});

test("low signs are found again and again when her lap is not in the picture", () => {
  for (const fps of [10, 15, 25, 30]) {
    for (const late of [0, 20, 40, 60]) {
      for (const lost of [false, true]) {
        const once = held(fps, { from: [0.5, 1.2], top: [0.6, 0.72], stay: 500, late }).filter(({ at }) => at < 3200);
        // On the first way down it is lost early, so that it was seen last in the middle of its way.
        const looks = [0, 1, 2].flatMap((k) => once.map(({ at, place }): Look => ({ at: at + k * 3200, left: null, right: place[1] > (lost && k === 0 && at > 1900 ? 0.86 : 0.99) ? null : hand(place), body: body() })));
        assert.equal(cutAll(looks).length, 3, `${fps} pictures a second, ${late} ms later${lost ? ", lost on the first way down" : ""}`);
      }
    }
  }
});

test("a resting hand that is found again does not hold up the end of a sign", () => {
  for (const fps of [10, 15, 25, 30]) {
    const looks = held(fps, { stay: 400 }).map(({ at, place }): Look => ({ at, left: at > 1300 && at < 2550 ? null : hand([0.86, 0.95], { side: -1 }), right: hand(place), body: body() }));
    const last = cutOne(looks).at(-1)!.at;
    assert.ok(last < 2500, `it ends at ${last}, ${fps} pictures a second`);
  }
});

test("a resting hand that is hidden while the shoulders are found is no sign", () => {
  for (const every of [40, 100, 250]) {
    for (const found of [5, 12, 20]) {
      const looks: Look[] = Array.from({ length: 80 }, (_, i) => ({ at: 1000 + i * every, left: null, right: i < 5 || i >= 20 ? hand([0.5, 0.95]) : null, body: i < found ? null : body() }));
      assert.equal(cutAll(looks).length, 0, `shoulders in picture ${found}, every ${every} ms`);
    }
  }
});

test("two signs in a row are two signs", () => {
  const first = sign(SIGNS.mouth!);
  assert.equal(cutAll([...first, ...sign(SIGNS.wave!, { start: first.at(-1)!.at + 40 })]).length, 2);
});

test("the same sign again is nearer than another one, nearer to the camera, slower camera, without shoulders", () => {
  const examples = Object.fromEntries(Object.entries(SIGNS).map(([name, move]) => [name, shownPrint(toTrace(cutOne(sign(move))), net)]));
  for (const [name, move] of Object.entries(SIGNS)) {
    for (const [how, looks] of Object.entries({
      again: sign(move, { seed: 5 }), near: sign(move, { seed: 6, scale: 1.4 }), far: sign(move, { seed: 7, scale: 0.6 }), slowCamera: sign(move, { seed: 8, fps: 10 }), otherHand: sign(move, { seed: 9, side: "left" }),
    })) {
      const attempt = signPrint(toTrace(cutOne(looks)), net);
      const order = Object.entries(examples).map(([other, example]) => ({ other, distance: signDistance(attempt, example) })).sort((a, b) => a.distance - b.distance);
      assert.equal(order[0]!.other, name, `${name}, ${how}: ${JSON.stringify(order)}`);
    }
  }
});

test("a print has no gaps, whatever was seen", () => {
  const looks = sign(SIGNS.chest!, { sees: false });
  for (const some of [looks.slice(0, 1), looks, looks.map((look) => ({ ...look, right: null })), looks.map((look, i) => (i % 3 === 0 ? look : { ...look, right: null }))]) {
    const print = signPrint(toTrace(some), net);
    assert.ok(print.ways.every(({ path }) => path.every(Number.isFinite)));
    assert.ok(signDistance(print, shownPrint(toTrace(some), net)) < 1e-6);
  }
});

const seen = (at: number, hands: readonly SeenHand[], pose: Seen["pose"] = null): Seen => ({ at, width: 640, height: 480, hands, pose });
const asSeen = (at: Point, label: string, score = 0.9): SeenHand => ({ landmarks: hand(at).map(([x, y]) => ({ x, y })), label, score });

test("a hand keeps its side when the tracker names it wrongly for a moment", () => {
  const follower = new HandFollower();
  for (let i = 0; i < 20; i += 1) {
    const look = follower.look(seen(i * 40, [asSeen([0.3 + i * 0.01, 0.5], i === 7 || i === 8 ? "Left" : "Right")]));
    assert.ok(look.right !== null && look.left === null, `picture ${i}`);
  }
});

test("two hands get two sides, even when the tracker calls both the same", () => {
  const look = new HandFollower().look(seen(0, [asSeen([0.2, 0.5], "Right", 0.95), asSeen([0.8, 0.5], "Right", 0.6)]));
  assert.ok(look.left !== null && look.right !== null);
  assert.ok(look.right[0]![0] < look.left[0]![0], "the surer one keeps its name");
});

test("resting hands do not move, whatever the tracker calls them", () => {
  const places: Record<string, readonly [Point, Point]> = { apart: [[0.3, 0.9], [0.72, 0.9]], folded: [[0.47, 0.9], [0.56, 0.92]], "in front of her chest": [[0.45, 0.6], [0.58, 0.6]] };
  const names: Record<string, (i: number) => readonly [string, string]> = {
    "wrong at first": (i) => (i < 3 ? ["Left", "Right"] : ["Right", "Left"]),
    "both the same at first": (i) => (i < 3 ? ["Left", "Left"] : ["Right", "Left"]),
    "always both the same": () => ["Right", "Right"],
    "wrong now and then": (i) => (i % 17 < 5 ? ["Left", "Right"] : ["Right", "Left"]),
  };
  const pose = Array.from({ length: 33 }, (_, i) => ({ x: i === 11 ? 0.66 : i === 12 ? 0.36 : 0.5, y: 0.4, visibility: 1 }));
  for (const [place, [one, two]] of Object.entries(places)) {
    for (const [how, call] of Object.entries(names)) {
      for (const every of [40, 70, 140]) {
        // Both are hidden for 0.6 s now and then, and the first one is back a little earlier.
        for (const hides of [false, true]) {
          const [follower, cutter] = [new HandFollower(), new SignCutter()];
          for (let i = 0; i < 200; i += 1) {
            const at = 1000 + i * every;
            const hidden = hides ? at % 4000 : 0;
            const [a, b] = call(i);
            const hands = [...(hidden > 3100 && hidden < 3700 ? [] : [asSeen(one, a, 0.85)]), ...(hidden > 3100 ? [] : [asSeen(two, b, 0.95)])];
            assert.equal(cutter.push(follower.look(seen(at, hands, i % 5 === 0 ? pose : null))), null, `${place}, names ${how}, every ${every} ms, ${hides ? "sometimes hidden" : "always seen"}, picture ${i}`);
          }
        }
      }
    }
  }
});

test("the body is remembered between two looks at it, but not for long", () => {
  const follower = new HandFollower();
  const pose = Array.from({ length: 33 }, (_, i) => ({ x: i / 33, y: 0.5, visibility: i === 11 ? 0.1 : 0.9 }));
  assert.equal(follower.look(seen(0, [], pose)).body?.[5], null, "a hidden shoulder is no shoulder");
  assert.notEqual(follower.look(seen(200, [])).body, null);
  assert.equal(follower.look(seen(1000, [])).body, null);
});

test("broken numbers of the tracker are left out", () => {
  const broken = asSeen([0.3, 0.5], "Right");
  const look = new HandFollower().look(seen(0, [{ ...broken, landmarks: broken.landmarks.map((point, i) => (i === 3 ? { x: Number.NaN, y: 0 } : point)) }, { ...broken, landmarks: broken.landmarks.slice(1) }]));
  assert.equal(look.right, null);
  assert.equal(broken.landmarks.length, HAND_POINTS);
});
