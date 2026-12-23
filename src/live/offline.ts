/** Keeps the app usable without internet and brings new versions in without disturbing anybody. The work is done by public/sw.js. */
import { signal, type ReadonlySignal } from "@preact/signals";

const stored = signal<"nothing" | "board" | "all">("nothing");
/** What works without internet: nothing yet, the board and listening, or signs as well. */
export const offline: ReadonlySignal<"nothing" | "board" | "all"> = stored;

/** Asks for the hand tracker to be stored; the answer shows in `offline`. */
export function storeHands(): void { navigator.serviceWorker?.controller?.postMessage("fill"); }

/** This page was loaded by a switch to another version. */
const SWITCHED = "amysecho-switched";
function wasSwitched(): boolean {
  try {
    const yes = sessionStorage.getItem(SWITCHED) !== null;
    sessionStorage.removeItem(SWITCHED);
    return yes;
  } catch { return true; }
}

/** Called before anything else: when the start of a version fails, the next one still gets in. */
export async function startOffline(): Promise<void> {
  const workers = navigator.serviceWorker;
  if (workers === undefined) return;
  const updating = workers.controller !== null;
  if (updating) stored.value = "board";
  // Nothing runs before the first tap, so until then the page can be loaded again without disturbing anybody.
  let used = false;
  for (const kind of ["pointerdown", "keydown", "click"]) addEventListener(kind, () => { used = true; }, { capture: true, once: true });
  // One switch for each time somebody opens or reloads the app. While a version is being published, old and new answers can take turns, and the board must not flicker between them.
  const switched = wasSwitched();
  const free = (): boolean => updating && !used && !switched;

  workers.addEventListener("message", ({ data }: MessageEvent<{ readonly handsStored?: boolean }>) => {
    if (data?.handsStored !== undefined) stored.value = data.handsStored ? "all" : "board";
  });
  workers.addEventListener("controllerchange", () => {
    if (stored.value === "nothing") stored.value = "board";
    const next = workers.controller;
    // A page can only be loaded when the new worker is ready, about a second later. Whoever taps until then keeps this page; its files stay (public/sw.js).
    const show = (): void => {
      if (next?.state !== "activated" || !free()) return;
      sessionStorage.setItem(SWITCHED, "yes");
      location.reload();
    };
    next?.addEventListener("statechange", show);
    show();
  });
  try {
    // While the browser is looking for a new version by itself, `register` only answers when that is done; on a bad line that is never.
    const known = updating ? await workers.getRegistration() : undefined;
    const registration = known?.scope === new URL("./", document.baseURI).href ? known : await workers.register("./sw.js");
    const letIn = (): void => { if (registration.waiting !== null && free()) registration.waiting.postMessage("take over"); };
    // A version is let in when it has been loaded. When loading it fails, one that was already waiting is.
    const watch = (): void => registration.installing?.addEventListener("statechange", letIn);
    registration.addEventListener("updatefound", watch);
    watch();
    if (updating) {
      // One may be waiting since the app was used last time, but one reload has to show the newest. Without internet, or when the answer takes too long, the waiting one is it.
      await Promise.race([registration.update().catch(() => undefined), new Promise((resolve) => { setTimeout(resolve, 3000); })]);
      if (registration.installing === null) letIn();
    }
    await workers.ready;
    // The hand tracker is large; it is stored once the board has long been usable. A new version would have to wait for it, and stores it itself.
    setTimeout(() => { if (registration.installing === null && registration.waiting === null) storeHands(); }, 8000);
  } catch (error) {
    console.warn("Offline copy not available:", error);
  }
}
