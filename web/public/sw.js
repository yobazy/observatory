// Observatory's service worker, for the web build only (src/web/sw.ts
// registers it). It keeps the app shell so the home-screen app paints at once,
// even when the hub is out of reach (S54), and shows the hub's pushes (S45).
//
// The page (index.html) comes from the copy kept here, and is fetched again
// behind it: a new build shows at the next open. Hashed assets never change
// under their names, so a kept one is used as it is. Each build's shell goes
// in a cache of its own, and only the last two are kept. Other files (icons,
// the manifest) come from the hub when it answers. Nothing that talks
// to the hub (the socket, uploads, previews, pushes) is ever kept.

const PREFIX = "shell-";
const PAGE = "/";
const KEEP = 2;
const LIVE = ["/ws", "/upload", "/transcribe", "/preview", "/push", "/alive"];

const isLive = (path) => LIVE.some((p) => path === p || path.startsWith(`${p}/`));

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

/** The shell caches, newest first (named by when they started). */
async function shells() {
  const names = (await caches.keys()).filter((n) => n.startsWith(PREFIX));
  return names.sort((a, b) => Number(b.slice(PREFIX.length)) - Number(a.slice(PREFIX.length)));
}

async function newest() {
  const [name] = await shells();
  return caches.open(name ?? `${PREFIX}${Date.now()}`);
}

/** The newest build's page. (`caches.match` would find the oldest.) */
async function keptPage() {
  for (const name of await shells()) {
    const res = await (await caches.open(name)).match(PAGE);
    if (res) return res;
  }
  return undefined;
}

/** Fetch the page, and keep it. A page that differs from the kept one is a
 *  new build: it starts a new cache, and the oldest go. */
async function refreshPage() {
  const res = await fetch(PAGE, { cache: "no-store", credentials: "same-origin" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.includes("text/html")) return res;
  const text = await res.clone().text();
  const kept = await keptPage();
  if (kept && (await kept.text()) === text) return res;
  const cache = await caches.open(`${PREFIX}${Date.now()}`);
  await cache.put(PAGE, res.clone());
  const all = await shells();
  await Promise.all(all.slice(KEEP).map((n) => caches.delete(n)));
  return res;
}

async function page(event) {
  const kept = await keptPage();
  const fresh = refreshPage();
  if (kept) {
    event.waitUntil(fresh.catch(() => {}));
    return kept;
  }
  return fresh;
}

async function keep(req, res) {
  if (res.ok && res.type === "basic") await (await newest()).put(req, res.clone());
  return res;
}

/** A hashed asset: the kept copy, else the hub's, kept. */
async function asset(req) {
  return (await caches.match(req)) ?? keep(req, await fetch(req));
}

/** Anything else (icons, the manifest, fonts): the hub's, else the kept copy. */
async function other(req) {
  try {
    const res = await fetch(req);
    if (res.ok) return keep(req, res);
    return (await caches.match(req)) ?? res;
  } catch (e) {
    const kept = await caches.match(req);
    if (kept) return kept;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || isLive(url.pathname) || url.pathname === "/sw.js") return;
  if (req.mode === "navigate") return event.respondWith(page(event));
  event.respondWith(url.pathname.startsWith("/assets/") ? asset(req) : other(req));
});

// Pushes from the hub (S45, serve/push.rs): {title, body, thread, waiting}.
// Each one shows a banner (iOS insists), one per thread, and sets the badge
// to the threads waiting on you.
self.addEventListener("push", (event) => {
  let note = {};
  try {
    note = event.data ? event.data.json() : {};
  } catch {
    note = { title: event.data ? event.data.text() : "" };
  }
  const shown = self.registration.showNotification(note.title || "Observatory", {
    body: note.body || "",
    tag: note.thread || "observatory",
    data: { thread: note.thread || null },
    icon: "/icon-192.png",
    badge: "/icon-192.png",
  });
  const badge =
    typeof note.waiting === "number" && "setAppBadge" in self.navigator
      ? note.waiting > 0
        ? self.navigator.setAppBadge(note.waiting)
        : self.navigator.clearAppBadge()
      : Promise.resolve();
  event.waitUntil(Promise.all([shown, badge.catch(() => {})]));
});

/** A tap on a banner opens its thread (S48): in the app if it's open. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const thread = event.notification.data && event.notification.data.thread;
  const url = thread ? `/?thread=${encodeURIComponent(thread)}` : "/";
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = open.find((c) => new URL(c.url).origin === location.origin);
      // The page opens it without a reload (threadLink.ts).
      if (client) {
        if (thread) client.postMessage({ type: "open-thread", thread });
        await client.focus().catch(() => {});
        return;
      }
      return self.clients.openWindow(url);
    })(),
  );
});
