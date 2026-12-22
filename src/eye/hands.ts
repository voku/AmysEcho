/**
 * From what the hand tracker reports to "her left hand" and "her right hand".
 *
 * The tracker names each hand anew in every picture and now and then names
 * it wrongly. So every hand is followed from picture to picture, and its
 * name is what the tracker said most often so far.
 */
import type { Side } from "../data/types.ts";
import { BODY, HAND_POINTS, type Look, type Point } from "./trace.ts";

export interface SeenPoint { readonly x: number; readonly y: number; readonly visibility?: number }
export interface SeenHand { readonly landmarks: readonly SeenPoint[]; /** "Left" or "Right": her own side, on a picture that is not mirrored. */ readonly label: string; readonly score: number }
/** What the tracker worker sends per picture; x and y from 0 to 1. */
export interface Seen { readonly at: number; readonly width: number; readonly height: number; readonly hands: readonly SeenHand[]; readonly pose: readonly SeenPoint[] | null }

interface Followed { wrist: Point; size: number; at: number; votes: number }

/** Not seen for longer than this: the next hand there may be the other one. */
const FORGOTTEN_AFTER_MS = 400;
const LEAST_VISIBLE = 0.5;

const far = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class HandFollower {
  #followed: Followed[] = [];
  #body: { readonly points: readonly (Point | null)[]; readonly at: number } | null = null;

  reset(): void { this.#followed = []; this.#body = null; }

  look(seen: Seen): Look {
    const scale = seen.width / seen.height;
    const place = (point: SeenPoint): Point => [point.x * scale, point.y];
    this.#followed = this.#followed.filter((one) => seen.at - one.at <= FORGOTTEN_AFTER_MS);
    const free = new Set(this.#followed);
    const hands = seen.hands
      .filter((hand) => hand.landmarks.length === HAND_POINTS && hand.landmarks.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
      .map((hand) => ({ points: hand.landmarks.map(place), vote: hand.label === "Left" ? hand.score : hand.label === "Right" ? -hand.score : 0 }));
    const pairs = hands.flatMap((hand, i) => [...free].map((one) => ({ i, one, distance: far(hand.points[0]!, one.wrist) / Math.max(one.size, 1e-3) }))).sort((a, b) => a.distance - b.distance);
    const matched = new Map<number, Followed>();
    for (const { i, one, distance } of pairs) {
      if (matched.has(i) || !free.has(one) || distance > 2.5) continue;
      matched.set(i, one);
      free.delete(one);
    }
    const sided = hands.map((hand, i) => {
      const wrist = hand.points[0]!;
      const size = far(wrist, hand.points[9]!);
      const one = matched.get(i) ?? { wrist, size, at: seen.at, votes: 0 };
      if (!matched.has(i)) this.#followed.push(one);
      one.wrist = wrist;
      one.size = size;
      one.at = seen.at;
      // Old votes fade, so that a wrong start is corrected.
      one.votes = one.votes * 0.95 + hand.vote;
      return { points: hand.points, votes: one.votes };
    }).sort((a, b) => Math.abs(b.votes) - Math.abs(a.votes));
    const found: Record<Side, readonly Point[] | null> = { left: null, right: null };
    for (const hand of sided) {
      const side: Side = hand.votes >= 0 ? "left" : "right";
      if (found[side] === null) found[side] = hand.points;
      else if (found[side === "left" ? "right" : "left"] === null) found[side === "left" ? "right" : "left"] = hand.points;
    }
    if (seen.pose !== null) {
      this.#body = {
        at: seen.at,
        points: BODY.map((i) => { const point = seen.pose![i]; return point === undefined || (point.visibility ?? 1) < LEAST_VISIBLE ? null : place(point); }),
      };
    }
    // The body moves slowly: between two looks at it the last one counts.
    const body = this.#body !== null && seen.at - this.#body.at <= FORGOTTEN_AFTER_MS ? this.#body.points : null;
    return { at: seen.at, left: found.left, right: found.right, body };
  }
}
