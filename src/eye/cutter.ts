/**
 * Cuts signs out of the running camera: from the first movement of a hand to
 * the moment both hands are still or gone. The same cut is used when a sign
 * is taught and when it is recognised, so both are comparable.
 *
 * All speeds are in widths of her shoulders per second, so that it does not
 * matter how far from the camera she sits, or whether she walks past it.
 */
import type { Side } from "../data/types.ts";
import { HAND_POINTS, type Look, type Point } from "./trace.ts";

/** A hand this fast has begun a sign; slower than the second value it rests. */
const BEGINS = 0.9;
const RESTS = 0.5;
/** Speed is measured over this long and on smoothed places, because single looks tremble. */
const OVER_MS = 150;
const SMOOTH_MS = 60;
/** Fingers move less far than hands do. */
const FINGERS = 2.5;
const BEGINS_FOR_MS = 80;
export const STILL_MS = 600;
export const LONGEST_SIGN_MS = 5000;
const LEAD_MS = 200;
const TAIL_MS = 120;
/** A smaller movement than this is fidgeting. */
const LEAST_TRAVEL = 0.3;
/** Slow phones find hands in only 5 pictures a second. */
const LEAST_LOOKS = 3;
/** Without shoulders in the picture: they are about this many palms wide. */
const PALMS = 4.7;

/** The hands of a look as seen from the body, smoothed. */
interface Moment { readonly at: number; readonly look: Look; readonly left: readonly Point[] | null; readonly right: readonly Point[] | null }
const SIDES: readonly Side[] = ["left", "right"];
const apart = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class SignCutter {
  #moments: Moment[] = [];
  #body: { x: number; y: number; width: number; /** Her shoulders were not seen yet. */ guessed: boolean } | null = null;
  #begins: number | null = null;
  #startedAt: number | null = null;
  #lastMoved = 0;

  get moving(): boolean { return this.#startedAt !== null; }

  reset(): void {
    this.#moments = [];
    this.#body = null;
    this.#begins = null;
    this.#startedAt = null;
  }

  /** Feeds one look; returns the looks of the sign that ended with it, if one did. */
  push(look: Look): Look[] | null {
    const moment = this.#place(look);
    this.#moments.push(moment);
    const moves = this.#speed(moment) > (this.moving ? RESTS : BEGINS);
    if (this.#startedAt === null) {
      if (!moves) this.#begins = null;
      else this.#begins ??= look.at;
      if (this.#begins !== null && look.at - this.#begins >= BEGINS_FOR_MS) {
        this.#startedAt = this.#begins - OVER_MS - LEAD_MS;
        this.#lastMoved = look.at;
      } else {
        const oldest = (this.#begins ?? look.at) - OVER_MS * 2 - LEAD_MS;
        this.#moments = this.#moments.filter((one) => one.at >= oldest);
      }
      return null;
    }
    if (moves) this.#lastMoved = look.at;
    if (look.at - this.#lastMoved < STILL_MS && look.at - this.#startedAt < LONGEST_SIGN_MS) return null;
    return this.#cut(this.#startedAt);
  }

  /** Ends a running sign now: no more pictures are coming. */
  finish(): Look[] | null { return this.#startedAt === null ? null : this.#cut(this.#startedAt); }

  #cut(startedAt: number): Look[] | null {
    const until = this.#lastMoved + TAIL_MS;
    const sign = this.#moments.filter((one) => one.at >= startedAt && one.at <= until);
    this.#moments = this.#moments.filter((one) => one.at > until);
    this.#startedAt = null;
    this.#begins = null;
    // Before the hand came into the picture there is nothing to see.
    const first = sign.findIndex((one) => one.left !== null || one.right !== null);
    const last = sign.findLastIndex((one) => one.left !== null || one.right !== null);
    const seen = first < 0 ? [] : sign.slice(first, last + 1);
    return seen.length < LEAST_LOOKS || !this.#isSign(seen) ? null : seen.map((one) => one.look);
  }

  /** The hands as seen from the body. */
  #place(look: Look): Moment {
    const [a, b] = [look.body?.[5], look.body?.[6]];
    const hands = [look.left, look.right].filter((hand) => hand !== null);
    if (a && b && apart(a, b) > 0.02) {
      const now = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, width: apart(a, b), guessed: false };
      const old = this.#body;
      // The width changes when she turns; the place follows at once.
      this.#body = old === null || old.guessed ? now : { ...now, width: old.width + 0.2 * (now.width - old.width) };
      if (old?.guessed) {
        // Now it is known where the hands were all the time. Without this, hands at rest would seem to jump.
        const earlier = this.#moments;
        this.#moments = [];
        for (const one of earlier) this.#moments.push(this.#placed(one.look));
        this.#begins = null;
      }
    } else if (this.#body === null && hands.length > 0) {
      this.#body = { x: 0, y: 0, width: Math.max(0.02, PALMS * Math.max(...hands.map((hand) => apart(hand[0]!, hand[9]!)))), guessed: true };
    }
    return this.#placed(look);
  }

  #placed(look: Look): Moment {
    const body = this.#body;
    const last = this.#moments.at(-1);
    const share = last === undefined ? 1 : 1 - Math.exp(-(look.at - last.at) / SMOOTH_MS);
    const place = (side: Side): readonly Point[] | null => {
      const before = last?.[side] ?? null;
      return look[side] === null || body === null ? null : look[side].map((point, i) => {
        const [x, y] = [(point[0] - body.x) / body.width, (point[1] - body.y) / body.width];
        const old = before?.[i];
        return old === undefined ? [x, y] : [old[0] + share * (x - old[0]), old[1] + share * (y - old[1])];
      });
    };
    return { at: look.at, look, left: place("left"), right: place("right") };
  }

  /** How fast the faster hand moves, or its fingers. A hand that comes into the picture moves. */
  #speed(now: Moment): number {
    let before: Moment | null = null;
    for (const one of this.#moments) {
      if (one.at > now.at - OVER_MS * 0.7) break;
      if (one.at >= now.at - OVER_MS * 2.5) before = one;
    }
    if (before === null) return 0;
    const seconds = (now.at - before.at) / 1000;
    return Math.max(...SIDES.map((side) => {
      const [to, from] = [now[side], before[side]];
      if (to === null) return 0;
      // It may only have been overlooked for a moment.
      if (from === null) return this.#moments.some((one) => one[side] !== null && one !== now && one.at < now.at - OVER_MS * 0.7) ? 0 : BEGINS * 1.5;
      let fingers = 0;
      for (let i = 1; i < HAND_POINTS; i += 1) fingers += apart([to[i]![0] - to[0]![0], to[i]![1] - to[0]![1]], [from[i]![0] - from[0]![0], from[i]![1] - from[0]![1]]) / (HAND_POINTS - 1);
      return Math.max(apart(to[0]!, from[0]!), FINGERS * fingers) / seconds;
    }));
  }

  /** Neither fidgeting nor just the hand sinking after a sign that was held. */
  #isSign(sign: readonly Moment[]): boolean {
    let far = false;
    let onlySinks = true;
    for (const side of SIDES) {
      const hand = sign.flatMap((one) => (one[side] === null ? [] : [one[side]]));
      if (hand.length < 2) continue;
      const [start, end] = [hand[0]![0]!, hand.at(-1)![0]!];
      let way = 0;
      let reach = 0;
      let fingers = 0;
      hand.forEach((points, i) => {
        if (i > 0) way += apart(points[0]!, hand[i - 1]![0]!);
        reach = Math.max(reach, apart(points[0]!, start));
        for (const tip of [4, 8, 12, 16, 20]) fingers = Math.max(fingers, apart([points[tip]![0] - points[0]![0], points[tip]![1] - points[0]![1]], [hand[0]![tip]![0] - start[0], hand[0]![tip]![1] - start[1]]));
      });
      if (reach < LEAST_TRAVEL && fingers < LEAST_TRAVEL / 2) continue;
      far = true;
      const sinks = end[1] - start[1];
      // It was up when it began, and went down the short way.
      onlySinks &&= start[1] < 1 && sinks > 0.35 && sinks > 0.6 * way;
    }
    return far && !onlySinks;
  }
}
