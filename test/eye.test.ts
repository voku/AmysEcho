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
