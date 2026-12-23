/*
 * Keeps the whole app on the device, so that the board speaks without
 * internet. Written by hand; scripts/finish-build.ts fills in the lists.
 *
 * The app's files are stored together at install: all or none, and only when
 * each one is the file that was built. A new version waits until a page says
 * that nobody has tapped in it yet (src/live/offline.ts), or until no window
 * is open. Another window may be in use then, so the files of the version
 * before stay until the next one comes. Every file whose content can change
 * has it in its name, so the two never mix. The hand tracker (25 MB) has a
 * store of its own, filled later, so that a slow network never keeps the board
 * from being ready.
 */
const VERSION = "";
/** [address, SHA-256] */
const APP = [];
const EYE = [];
const POLICY = "";

const APP_STORE = `amysecho-ng-${VERSION}`;
const EYE_STORE = `amysecho-eye-${EYE[0]?.split("/")[1] ?? ""}`;
const absolute = (path) => new URL(path, self.registration.scope).href;
/** The pages of the app before it was rebuilt never let a new version in, so it lets itself in. Their stores had longer names. */
const REBUILT = /^amysecho-ng-[0-9a-f]{12}$/;
/** Holds the names of the stores of the version that answers. The newest stores can belong to one that never got its turn. */
const NOW = "amysecho-now";
const beforeRebuild = async () => (await caches.keys()).some((name) => /^amysecho-(ng|tracker)-/.test(name) && !REBUILT.test(name));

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
    if (await beforeRebuild()) await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const reload = await beforeRebuild();
    const others = (await caches.keys()).filter((name) => /^amysecho-(ng|eye|tracker)-/.test(name) && name !== APP_STORE && name !== EYE_STORE);
    const now = await caches.open(NOW);
    const before = await (await now.match(absolute(NOW)))?.json() ?? [];
    await now.put(absolute(NOW), new Response(JSON.stringify([APP_STORE, EYE_STORE])));
    // The first published version left no note. It is the oldest then.
    if (!others.some((name) => REBUILT.test(name) && before.includes(name))) before.push(...[REBUILT, /^amysecho-eye-/].map((kind) => others.find((name) => kind.test(name))));
    // The next version may already be filling its store.
    const next = self.registration.installing ?? self.registration.waiting;
    await Promise.all(others.filter((name) => !before.includes(name) && (next === null || !REBUILT.test(name))).map((name) => caches.delete(name)));
    await self.clients.claim();
    // Not waited for: the pages get their files only when this is done.
    if (reload) for (const page of await self.clients.matchAll({ type: "window" })) page.navigate?.(page.url.split("#")[0]).catch(() => undefined);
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
      ?? (request.mode === "navigate" ? await app.match(absolute("./")) : undefined)
      // A window that still shows the version before.
      ?? await caches.match(request, { ignoreSearch: true });
    if (found === undefined) return fetch(request);
    return request.destination === "worker" ? guarded(found) : found;
  })());
});
