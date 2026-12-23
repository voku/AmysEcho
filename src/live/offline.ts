/** Keeps the app usable without internet and brings new versions in without disturbing anybody. The work is done by public/sw.js. */
import { signal, type ReadonlySignal } from "@preact/signals";

const stored = signal<"nothing" | "board" | "all">("nothing");
/** What works without internet: nothing yet, the board and listening, or signs as well. */
export const offline: ReadonlySignal<"nothing" | "board" | "all"> = stored;

/** Asks for the hand tracker to be stored; the answer shows in `offline`. */
export function storeHands(): void { navigator.serviceWorker?.controller?.postMessage("fill"); }

export async function startOffline(): Promise<void> {
  const workers = navigator.serviceWorker;
  if (workers === undefined) return;
  const updating = workers.controller !== null;
  if (updating) stored.value = "board";
  workers.addEventListener("message", ({ data }: MessageEvent<{ readonly handsStored?: boolean }>) => {
    if (data?.handsStored !== undefined) stored.value = data.handsStored ? "all" : "board";
  });
  workers.addEventListener("controllerchange", () => {
    stored.value = "board";
    if (!updating) return;
    // Another window took the new version, so this page's files are gone. Nothing is lost: everything is stored at once.
    if (document.hidden || performance.now() < 10_000) location.reload();
    else document.addEventListener("visibilitychange", () => location.reload(), { once: true });
  });
  try {
    const registration = await workers.register("./sw.js");
    // Loaded while the app was used last time. Now is the moment: nobody has started anything yet.
    registration.waiting?.postMessage("take over");
    await workers.ready;
    // The hand tracker is large; it is stored once the board has long been usable.
    setTimeout(storeHands, 8000);
  } catch (error) {
    console.warn("Offline copy not available:", error);
  }
}
