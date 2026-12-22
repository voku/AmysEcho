/**
 * What is kept of a sign: where the hands and a few points of the body were,
 * and when. Coordinates are in heights of the picture, not mirrored, so that
 * both axes have one scale. "left" is always her own left hand.
 */
import type { Side, SignTrace } from "../data/types.ts";

export const HAND_POINTS = 21;
/** Pose landmarks that are kept: nose, eyes, mouth corners, shoulders, elbows, wrists (MediaPipe numbering). */
export const BODY = [0, 2, 5, 9, 10, 11, 12, 13, 14, 15, 16] as const;
export const BODY_POINTS = BODY.length;
/** First the left hand, then the right hand, then the body. */
export const POINTS = 2 * HAND_POINTS + BODY_POINTS;
export const LEFT_AT = 0;
export const RIGHT_AT = HAND_POINTS;
export const BODY_AT = 2 * HAND_POINTS;
export const NOSE = BODY_AT;
export const LEFT_SHOULDER = BODY_AT + 5;
export const RIGHT_SHOULDER = BODY_AT + 6;

export const MISSING = -32768;
const SCALE = 1000;

export type Point = readonly [x: number, y: number];
/** One look at the camera. */
export interface Look {
  /** Milliseconds, any clock that never runs back. */
  readonly at: number;
  readonly left: readonly Point[] | null;
  readonly right: readonly Point[] | null;
  /** `BODY_POINTS` points; null where the pose was not seen. */
  readonly body: readonly (Point | null)[] | null;
}

const whole = (value: number): number => Math.max(-32767, Math.min(32767, Math.round(value * SCALE)));

export function toTrace(looks: readonly Look[]): SignTrace {
  const start = looks[0]?.at ?? 0;
  const points = new Int16Array(looks.length * POINTS * 2).fill(MISSING);
  looks.forEach((look, t) => {
    const write = (from: number, found: readonly (Point | null)[] | null): void => found?.forEach((point, i) => {
      if (point === null) return;
      const at = (t * POINTS + from + i) * 2;
      points[at] = whole(point[0]);
      points[at + 1] = whole(point[1]);
    });
    write(LEFT_AT, look.left);
    write(RIGHT_AT, look.right);
    write(BODY_AT, look.body);
  });
  return { v: 1, times: Uint16Array.from(looks, (look) => Math.min(65535, Math.round(look.at - start))), points };
}

export function fromTrace(trace: SignTrace): Look[] {
  const read = (t: number, from: number, count: number): (Point | null)[] => Array.from({ length: count }, (_, i) => {
    const at = (t * POINTS + from + i) * 2;
    return trace.points[at] === MISSING ? null : [trace.points[at]! / SCALE, trace.points[at + 1]! / SCALE];
  });
  const hand = (t: number, from: number): readonly Point[] | null => {
    const found = read(t, from, HAND_POINTS);
    return found.includes(null) ? null : (found as Point[]);
  };
  return Array.from(trace.times, (at, t) => {
    const body = read(t, BODY_AT, BODY_POINTS);
    return { at, left: hand(t, LEFT_AT), right: hand(t, RIGHT_AT), body: body.every((point) => point === null) ? null : body };
  });
}

/** Middle of the body and width of the shoulders. */
export interface Frame { readonly x: number; readonly y: number; readonly width: number }

export const other = (side: Side): Side => (side === "left" ? "right" : "left");
