/*
 * Keeps the whole app on the device, so that the board speaks without
 * internet. Written by hand; scripts/finish-build.ts fills in the lists.
 *
 * The app's files are stored together at install: all or none, and only when
 * each one is the file that was built. A new version waits until no window
 * shows the old one, or takes over when the app has just been opened: a page
 * never loses its files while somebody uses it. The hand tracker (25 MB) has
 * a store of its own, filled later, so that a slow network never keeps the
 * board from being ready.
 */
const VERSION = "";
/** [address, SHA-256] */
const APP = [];
const EYE = [];
const POLICY = "";

const APP_STORE = `amysecho-ng-${VERSION}`;
const EYE_STORE = `amysecho-eye-${EYE[0]?.split("/")[1] ?? ""}`;
const absolute = (path) => new URL(path, self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const store = await caches.open(APP_STORE);
    await Promise.all(APP.map(async ([path, sum]) => {
      // "reload" goes past the browser's own cache. A cache on the way may still mix old and new files: then this
      // version is not taken, the old one stays, and the browser tries again later.
      const response = await fetch(absolute(path), { cache: "reload" });
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
      if ([...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("") !== sum) throw new Error(`${path} is not the file of this version`);
      await store.put(absolute(path), response);
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // "amysecho-tracker-" was used by an earlier version of the app.
    const old = (await caches.keys()).filter((name) => /^amysecho-(ng|eye|tracker)-/.test(name) && name !== APP_STORE && name !== EYE_STORE);
    await Promise.all(old.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function fillEye() {
  const store = await caches.open(EYE_STORE);
  for (const path of EYE) if (await store.match(absolute(path)) === undefined) await store.add(absolute(path));
}
self.addEventListener("message", (event) => {
  if (event.data === "take over") event.waitUntil(self.skipWaiting());
  // Answers whether signs work without internet, too.
  if (event.data === "fill") event.waitUntil(fillEye().then(() => true, () => false).then((complete) => event.source?.postMessage({ handsStored: complete })));
});

/** Workers do not inherit the page's policy; they get it with their file. */
function guarded(response) {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", POLICY);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const app = await caches.open(APP_STORE);
    // The hand tracker asks for its loader a second time as "?task=pose".
    const found = await (await caches.open(EYE_STORE)).match(request, { ignoreSearch: true })
      ?? await app.match(request, { ignoreSearch: true })
      ?? (request.mode === "navigate" ? await app.match(absolute("./")) : undefined);
    if (found === undefined) return fetch(request);
    return request.destination === "worker" ? guarded(found) : found;
  })());
});
