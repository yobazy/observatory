// This device's notifications (S45): a Web Push subscription the hub sends
// to when a thread needs you (src-tauri/src/serve/push.rs). The service
// worker (web/public/sw.js) shows them.

export type PushState =
  /** No push here at all. */
  | "unsupported"
  /** iOS in a Safari tab: only a home-screen app may notify. */
  | "needs-home-screen"
  | "denied"
  | "off"
  | "on";

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function subscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  const text = await res.text();
  let said: unknown = text;
  try {
    said = JSON.parse(text);
  } catch {
    // Plain text: a refusal from auth.rs.
  }
  if (!res.ok) throw new Error(typeof said === "string" && said ? said : `The hub answered ${res.status}`);
  return said as T;
}

/** The base64url key the hub signs with, as bytes for `subscribe`. */
export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIos() && !standalone() ? "needs-home-screen" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  return (await subscription()) ? "on" : "off";
}

/** Ask for permission, subscribe with the hub's key, and tell the hub. */
export async function turnOn(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications aren't allowed for this page.");
  const reg = await navigator.serviceWorker.ready;
  const { key } = await post<{ key: string }>("/push/key", {});
  let sub = await reg.pushManager.getSubscription();
  // One made with another key (the hub's files were reset) won't take ours.
  if (sub && sub.options.applicationServerKey) {
    const had = new Uint8Array(sub.options.applicationServerKey);
    const want = keyBytes(key);
    if (had.length !== want.length || had.some((b, i) => b !== want[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await post("/push/subscribe", sub.toJSON());
}

export async function turnOff(): Promise<void> {
  const sub = await subscription();
  if (!sub) return;
  await post("/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export async function sendTest(): Promise<void> {
  const sub = await subscription();
  if (!sub) throw new Error("Turn on notifications first.");
  await post("/push/test", { endpoint: sub.endpoint });
}
