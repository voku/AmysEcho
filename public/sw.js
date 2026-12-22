/*
 * Keeps the whole app on the device, so that the board speaks without
 * internet. Written by hand; scripts/finish-build.ts fills in the lists.
 *
 * The app's files are stored together at install: all or none. The hand
 * tracker (25 MB) has a store of its own, filled later, so that a slow
 * network never keeps the board from being ready.
 */
const VERSION = "";
const APP = [];
const EYE = [];
const POLICY = "";

const APP_STORE = `amysecho-ng-${VERSION}`;
const EYE_STORE = `amysecho-eye-${EYE[0]?.split("/")[1] ?? ""}`;
const absolute = (path) => new URL(path, self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const store = await caches.open(APP_STORE);
    // "reload" goes past the browser's own cache: no mix of old and new files.
    await store.addAll(APP.map((path) => new Request(absolute(path), { cache: "reload" })));
    await self.skipWaiting();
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
  if (event.data === "fill") event.waitUntil(fillEye().catch(() => undefined));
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
    // The hand tracker asks for its loader a second time as "?task=pose".
    const found = await (await caches.open(EYE_STORE)).match(request, { ignoreSearch: true })
      ?? await (await caches.open(APP_STORE)).match(request.mode === "navigate" ? absolute("./") : request, { ignoreSearch: true });
    if (found === undefined) return fetch(request);
    return request.destination === "worker" ? guarded(found) : found;
  })());
});
