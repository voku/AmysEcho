/**
 * Cuts signs out of the running camera: from the first movement of a hand to
 * the moment both hands are still or gone. The same cut is used when a sign
 * is taught and when it is recognised, so both are comparable.
 *
 * All speeds are in widths of her shoulders per second, so that it does not
 * matter how far from the camera she sits, or whether she walks past it.
 *
 * The hand tracker loses a hand in a third of the pictures in which it moves
 * fast, on its way up and down, often takes left for right, and now and then
 * reports one hand twice. So a hand is compared with where it was seen last:
 * when it is somewhere else, it moved, even if nobody saw it. Which hand it is
 * follows from where it was rather than from its name. And a hand that lies
 * still in one place and then in another, without having been seen on its way,
 * is no sign: it was the other hand, or she put it there.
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
/** Not seen for longer than this: the hand was out of the picture, and comes back into it. */
const FORGOTTEN_AFTER_MS = 800;
/** A hand that was never there before and is first seen this high (0 is the height of the shoulders, 1 is one width of them below) came up for a sign. */
const RAISED = 0.5;
/** So long after the first picture, a hand that was not there has not just been found late. */
const ABSENT_MS = 300;
/** Without shoulders in the picture: they are about this many palms wide. */
const PALMS = 4.7;
/** Which of the two hands is this? The one that was nearer. One that was never seen before counts as this far away, in widths of her shoulders. */
const NEVER_SEEN = 1;
/** A hand that was hidden for less than this is compared with where it was before. */
const HIDDEN_MS = 3000;
/** Even a hand that only trembles stays closer to its place than this. */
const NUDGE = 0.06;
/** Now and then the tracker reports one hand twice. A second hand is seen in at least this many looks. */
const SECOND_HAND_LOOKS = 3;
/** Between looks further apart than this nobody saw how a hand got to its new place. */
const UNSEEN_MS = 250;
/** Going down at least this far is sinking. */
const SINKS = 0.2;

type Hand = readonly Point[] | null;
type Pair<T> = readonly [T, T];
/** One look with the hands as seen from the body and the wrists as seen in the picture, both smoothed. Each hand has its place in the pair, whatever the tracker calls it. */
interface Moment { readonly at: number; readonly look: Look; readonly hands: Pair<Hand>; readonly wrists: Pair<Point | null>; readonly names: Pair<Side | null> }
const BOTH = [0, 1] as const;
const TIPS = [4, 8, 12, 16, 20] as const;
const apart = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const fromWrist = (hand: readonly Point[], k: number): Point => [hand[k]![0] - hand[0]![0], hand[k]![1] - hand[0]![1]];

export class SignCutter {
  #moments: Moment[] = [];
  /** Where each hand was seen last before `#moments`. */
  #before: Pair<Moment | null> = [null, null];
  /** In how many looks each hand was seen. */
  #looks: [number, number] = [0, 0];
  #body: { x: number; y: number; width: number; /** Her shoulders were not seen yet. */ guessed: boolean } | null = null;
  #openedAt: number | null = null;
  /** Since when a hand moves, in which look it was last seen moving, and which one it is. */
  #begins: { readonly at: number; readonly last: number; readonly hand: 0 | 1 } | null = null;
  #startedAt: number | null = null;
  #lastMoved = 0;

  get moving(): boolean { return this.#startedAt !== null; }

  reset(): void {
    this.#moments = [];
    this.#before = [null, null];
    this.#looks = [0, 0];
    this.#body = null;
    this.#openedAt = null;
    this.#begins = null;
    this.#startedAt = null;
  }

  /** Feeds one look; returns the looks of the sign that ended with it, if one did. */
  push(look: Look): Look[] | null {
    this.#openedAt ??= look.at;
    this.#findBody(look);
    const moment = this.#placed(look);
    this.#moments.push(moment);
    for (const i of BOTH) if (moment.hands[i] !== null) this.#looks[i] += 1;
    const { speed, since, hand } = this.#speed(moment);
    const moves = speed > (this.moving ? RESTS : BEGINS);
    if (this.#startedAt === null) {
      const begun = this.#begins;
      if (moves) this.#begins = { at: begun?.at ?? since, last: look.at, hand };
      // A picture without the hand does not say that it stopped.
      else if (begun !== null && (moment.hands[begun.hand] !== null || look.at - begun.last > OVER_MS)) this.#begins = null;
      if (moves && look.at - this.#begins!.at >= BEGINS_FOR_MS) {
        this.#startedAt = this.#begins!.at - OVER_MS - LEAD_MS;
        this.#lastMoved = look.at;
      } else this.#forget((this.#begins?.at ?? look.at) - OVER_MS * 2 - LEAD_MS);
      return null;
    }
    if (moves) this.#lastMoved = look.at;
    if (look.at - this.#lastMoved < STILL_MS && look.at - this.#startedAt < LONGEST_SIGN_MS) return null;
    return this.#cut(this.#startedAt);
  }

  /** Ends a running sign now: no more pictures are coming. */
  finish(): Look[] | null { return this.#startedAt === null ? null : this.#cut(this.#startedAt); }

  #cut(startedAt: number): Look[] | null {
    this.#forget(startedAt);
    // When pictures are rare, a hand that is held after nobody saw it come up has hardly been seen by then.
    const least = this.#moments.filter((one) => one.hands.some((hand) => hand !== null))[LEAST_LOOKS - 1]?.at ?? 0;
    const until = Math.max(this.#lastMoved + TAIL_MS, least);
    const before = this.#before;
    const sign = this.#moments.filter((one) => one.at <= until);
    const after = this.#moments.filter((one) => one.at > until);
    this.#forget(until + 1);
    this.#startedAt = null;
    this.#begins = null;
    // Before the hand came into the picture there is nothing to see.
    const first = sign.findIndex((one) => one.hands.some((hand) => hand !== null));
    const last = sign.findLastIndex((one) => one.hands.some((hand) => hand !== null));
    const seen = first < 0 ? [] : sign.slice(first, last + 1);
    return seen.length < LEAST_LOOKS || !this.#isSign(seen, before, after) ? null : seen.map((one) => one.look);
  }

  /** The moment in which this hand was seen last, of those up to `end`. */
  #last(i: 0 | 1, end: number): Moment | null { return this.#moments.findLast((one) => one.at <= end && one.hands[i] !== null) ?? this.#before[i]; }

  /** Lets go of what is older than this, but not of where the hands were. */
  #forget(oldest: number): void {
    const old = this.#moments.filter((one) => one.at < oldest);
    const last = (i: 0 | 1): Moment | null => old.findLast((one) => one.hands[i] !== null) ?? this.#before[i];
    this.#before = [last(0), last(1)];
    this.#moments = this.#moments.slice(old.length);
  }

  #findBody(look: Look): void {
    const [a, b] = [look.body?.[5], look.body?.[6]];
    const hands = [look.left, look.right].filter((hand) => hand !== null);
    if (a && b && apart(a, b) > 0.02) {
      const now = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, width: apart(a, b), guessed: false };
      const old = this.#body;
      // The width changes when she turns; the place follows at once.
      this.#body = old === null || old.guessed ? now : { ...now, width: old.width + 0.2 * (now.width - old.width) };
      if (old?.guessed) {
        // Now it is known where the hands were all the time. Without this, hands at rest would seem to jump.
        const oldest = this.#moments[0]?.at ?? look.at;
        const earlier = [...new Set([...this.#before, ...this.#moments])].filter((one) => one !== null).sort((one, other) => one.at - other.at);
        this.#before = [null, null];
        this.#moments = [];
        for (const one of earlier) this.#moments.push(this.#placed(one.look));
        this.#forget(oldest);
        this.#begins = null;
      }
    } else if (this.#body === null && hands.length > 0) {
      this.#body = { x: 0, y: 0, width: Math.max(0.02, PALMS * Math.max(...hands.map((hand) => apart(hand[0]!, hand[9]!)))), guessed: true };
    }
  }

  /** The hands as seen from the body, each in the place of the pair where the same hand was before. */
  #placed(look: Look): Moment {
    const body = this.#body;
    const found = (["left", "right"] as const).flatMap((name) => (look[name] === null || body === null ? [] : [{ name, points: look[name].map(([x, y]): Point => [(x - body.x) / body.width, (y - body.y) / body.width]) }]));
    if (found.length === 1 && this.#begins !== null) this.#dropCopy();
    const last = [this.#last(0, look.at), this.#last(1, look.at)] as const;
    const against = (hand: (typeof found)[number] | undefined, i: 0 | 1): number => {
      if (hand === undefined) return 0;
      const one = last[i];
      if (one !== null) return apart(hand.points[0]!, one.hands[i]![0]!);
      const other = last[i === 0 ? 1 : 0];
      // Only one hand was ever there, so it is that one, whatever its name is and however far it went.
      return other !== null && found.length === 1 ? Number.MAX_VALUE : NEVER_SEEN;
    };
    const [one, two] = found;
    const pair = against(one, 0) + against(two, 1) <= against(one, 1) + against(two, 0) ? [one, two] as const : [two, one] as const;
    // Another name in another place may be the other hand: nothing to smooth.
    const smoothed = (now: Point, i: 0 | 1, old: (then: Moment) => Point): Point => {
      const then = last[i];
      if (then === null || (then.names[i] !== pair[i]!.name && apart(pair[i]!.points[0]!, then.hands[i]![0]!) > LEAST_TRAVEL)) return now;
      const [share, [x, y]] = [1 - Math.exp(-(look.at - then.at) / SMOOTH_MS), old(then)];
      return [x + share * (now[0] - x), y + share * (now[1] - y)];
    };
    const hand = (i: 0 | 1): Hand => pair[i]?.points.map((point, k) => smoothed(point, i, (then) => then.hands[i]![k]!)) ?? null;
    const wrist = (i: 0 | 1): Point | null => (pair[i] === undefined ? null : smoothed(look[pair[i].name]![0]!, i, (then) => then.wrists[i]!));
    return { at: look.at, look, hands: [hand(0), hand(1)], wrists: [wrist(0), wrist(1)], names: [pair[0]?.name ?? null, pair[1]?.name ?? null] };
  }

  /** Forgets a hand that was only seen for a moment beside the other one: it was the same hand. */
  #dropCopy(): void {
    const i = this.#looks[0] < this.#looks[1] ? 0 : 1;
    if (this.#looks[i] === 0 || this.#looks[i] >= SECOND_HAND_LOOKS || this.#looks[i === 0 ? 1 : 0] === 0) return;
    this.#looks[i] = 0;
    const without = <T,>([one, two]: Pair<T | null>): Pair<T | null> => (i === 0 ? [null, two] : [one, null]);
    this.#before = without(this.#before);
    this.#moments = this.#moments.map((one) => ({ ...one, hands: without(one.hands), wrists: without(one.wrists), names: without(one.names) }));
  }

  /** How fast the faster hand moves, or its fingers, since when, and which hand it is. */
  #speed(now: Moment): { readonly speed: number; readonly since: number; readonly hand: 0 | 1 } {
    let fastest: { speed: number; since: number; hand: 0 | 1 } = { speed: 0, since: now.at, hand: 0 };
    const longAgo = now.at - OVER_MS * 0.7;
    for (const i of BOTH) {
      const to = now.hands[i];
      if (to === null) continue;
      const last = this.#moments.findLast((one) => one !== now && one.hands[i] !== null) ?? this.#before[i];
      const from = this.#last(i, longAgo);
      let found = fastest;
      if (last === null || now.at - last.at > FORGOTTEN_AFTER_MS) {
        // It comes into the picture, unless this is one of the first pictures, or it was only hidden.
        const back = last !== null && now.at - last.at <= HIDDEN_MS && apart(to[0]!, last.hands[i]![0]!) < LEAST_TRAVEL / 2;
        if (!back && this.#moments[0]!.at <= longAgo) found = { speed: BEGINS * 1.5, since: now.at - BEGINS_FOR_MS, hand: i };
      } else if (from !== null) {
        // Where it was not seen for a while, nobody knows when in that time it moved.
        const longest = OVER_MS * 2.5;
        const speedFrom = (then: Moment): number => {
          let fingers = 0;
          for (let k = 1; k < HAND_POINTS; k += 1) fingers += apart(fromWrist(to, k), fromWrist(then.hands[i]!, k)) / (HAND_POINTS - 1);
          // When she leans over, her hand moves as seen from the shoulders, but not in the picture.
          const inPicture = apart(now.wrists[i]!, then.wrists[i]!) / this.#body!.width;
          return Math.max(Math.min(apart(to[0]!, then.hands[i]![0]!), inPicture), FINGERS * fingers) / (Math.min(now.at - then.at, longest) / 1000);
        };
        // Right after such a while, it is also compared with where it was found again.
        const again = now.at - from.at > longest ? this.#moments.find((one) => one.at > from.at && one.at < now.at && one.hands[i] !== null) : undefined;
        const speed = Math.max(speedFrom(from), again === undefined ? 0 : speedFrom(again));
        // A single look can be wrong, so the next one has to agree. When looks are rare, that would be too late.
        found = { speed, since: now.at - last.at < BEGINS_FOR_MS ? now.at : Math.max(last.at, now.at - longest), hand: i };
      }
      if (found.speed > fastest.speed) fastest = found;
    }
    return fastest;
  }

  /** Neither fidgeting, nor a hand at rest that was lost and found, nor just the hand sinking after a sign that was held. */
  #isSign(sign: readonly Moment[], before: Pair<Moment | null>, after: readonly Moment[]): boolean {
    const elsewhere = (hand: readonly Point[], start: readonly Point[]): boolean => apart(hand[0]!, start[0]!) >= LEAST_TRAVEL || TIPS.some((k) => apart(fromWrist(hand, k), fromWrist(start, k)) >= LEAST_TRAVEL / 2);
    let far = false;
    let onlySinks = true;
    for (const i of BOTH) {
      const seen = sign.filter((one) => one.hands[i] !== null);
      const first = seen[0];
      if (first === undefined) continue;
      const rest = before[i] !== null && first.at - before[i].at <= HIDDEN_MS ? before[i] : null;
      const way = rest === null ? seen : [rest, ...seen];
      const all = [...way, ...after.filter((one) => one.hands[i] !== null)];
      const wrist = (one: Moment): Point => one.hands[i]![0]!;
      const start = wrist(way[0]!);
      // Nobody saw it come up. But a hand that was only found late would rest and stay.
      if (rest === null && start[1] < RAISED && first.at - this.#openedAt! > ABSENT_MS && way.some((one) => apart(wrist(one), start) > NUDGE)) return true;
      // Away from where it was before, or from where it was found again. A single look can be wrong.
      const moved = [way[0]!, first].some((from) => all.filter((one) => elsewhere(one.hands[i]!, from.hands[i]!)).length > 1);
      if (!moved || this.#onlyFound(all, i)) continue;
      far = true;
      const sinks = wrist(way.at(-1)!)[1] - start[1];
      const length = way.reduce((sum, one, k) => (k === 0 ? 0 : sum + apart(wrist(one), wrist(way[k - 1]!))), 0);
      // It was up when it began, and went down the short way.
      onlySinks &&= start[1] < 1 && sinks > SINKS && sinks > 0.6 * length;
    }
    return far && !onlySinks;
  }

  /** It lay still, then lies still somewhere else, and has another name there or was not seen on its way. But when it only was not seen and went up, it did so for a sign. */
  #onlyFound(all: readonly Moment[], i: 0 | 1): boolean {
    const wrist = (one: Moment): Point => one.hands[i]![0]!;
    const [start, end] = [wrist(all[0]!), wrist(all.at(-1)!)];
    const k = all.findIndex((one) => apart(wrist(one), start) >= LEAST_TRAVEL / 2);
    if (k < 1 || all.slice(k).some((one) => apart(wrist(one), end) >= LEAST_TRAVEL / 2)) return false;
    const mostlyLeft = (some: readonly Moment[]): boolean => some.filter((one) => one.names[i] === "left").length * 2 > some.length;
    return mostlyLeft(all.slice(0, k)) !== mostlyLeft(all.slice(k)) || (all[k]!.at - all[k - 1]!.at > UNSEEN_MS && start[1] - end[1] < RAISED);
  }
}
