/**
 * Finds hands and body in camera pictures, off the main thread. Pictures
 * come in, numbers go out; each picture is closed at once and never kept.
 */
import { FilesetResolver, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Seen, SeenPoint } from "../eye/hands.ts";

export type Engine = "GPU" | "CPU";
export type EyeRequest =
  | { readonly type: "open"; readonly base: string; readonly engine: Engine }
  | { readonly type: "look"; readonly image: ImageBitmap; readonly at: number };
export type EyeReply =
  | { readonly type: "ready"; readonly engine: Engine }
  | { readonly type: "seen"; readonly seen: Seen; readonly tookMs: number }
  | { readonly type: "failed"; readonly message: string };

/** The shoulders move slowly; looking for them in every fifth picture is enough. */
const BODY_EVERY = 5;

const scope = self as unknown as { postMessage(reply: EyeReply): void; onmessage: ((event: MessageEvent<EyeRequest>) => void) | null };
let hands: HandLandmarker | null = null;
let body: PoseLandmarker | null = null;
let count = 0;
let lookedAt = 0;

const plain = (points: readonly { x: number; y: number; visibility?: number }[]): SeenPoint[] => points.map(({ x, y, visibility }) => (visibility === undefined ? { x, y } : { x, y, visibility }));

async function open(base: string, engine: Engine): Promise<void> {
  const files = await FilesetResolver.forVisionTasks(`${base}wasm`, true);
  // Without one, some browsers on an iPhone look for a page to put a canvas into, and a worker has none.
  const canvas = (): { canvas: OffscreenCanvas } => ({ canvas: new OffscreenCanvas(1, 1) });
  hands = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}hand_landmarker.task`, delegate: engine }, ...canvas(),
    runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  // A module worker runs a wasm loader once per address, so the second task needs another one.
  body = await PoseLandmarker.createFromOptions({ ...files, wasmLoaderPath: `${files.wasmLoaderPath}?task=pose` }, {
    baseOptions: { modelAssetPath: `${base}pose_landmarker_lite.task`, delegate: engine }, ...canvas(), runningMode: "VIDEO", numPoses: 1,
  });
  // Some graphics chips fail only at the first picture. Better now than when she signs.
  const blank = new ImageData(64, 64);
  hands.detectForVideo(blank, 1);
  body.detectForVideo(blank, 1);
}

async function start(base: string, engine: Engine): Promise<void> {
  try {
    await open(base, engine);
    scope.postMessage({ type: "ready", engine });
  } catch (error) {
    hands?.close();
    body?.close();
    hands = body = null;
    if (engine === "GPU") { await start(base, "CPU"); return; }
    scope.postMessage({ type: "failed", message: String((error as Error)?.message ?? error) });
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === "open") { void start(data.base, data.engine); return; }
  const { image, at } = data;
  const before = performance.now();
  try {
    if (hands === null) return;
    // The first picture of an attempt has to show where her body is.
    if (at - lookedAt > 500) count = 0;
    lookedAt = at;
    const found = hands.detectForVideo(image, at);
    const pose = body !== null && count % BODY_EVERY === 0 ? body.detectForVideo(image, at).landmarks[0] ?? null : null;
    count += 1;
    scope.postMessage({
      type: "seen", tookMs: performance.now() - before,
      seen: {
        at, width: image.width, height: image.height, pose: pose === null ? null : plain(pose),
        hands: found.landmarks.map((points, i) => ({ landmarks: plain(points), label: found.handedness[i]?.[0]?.categoryName ?? "", score: found.handedness[i]?.[0]?.score ?? 0 })),
      },
    });
  } catch (error) {
    scope.postMessage({ type: "failed", message: String((error as Error)?.message ?? error) });
  } finally {
    image.close();
  }
};
