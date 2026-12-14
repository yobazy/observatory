// What the web build gets for `@tauri-apps/api/core`, `/event`, `/window`,
// `/webview`, `/app` and `/path` (vite.config.ts aliases them here): the same
// names, over the socket to `observatory serve` (socket.ts). Window features
// have no window to act on, so they do nothing.

import { dispatch, invoke as call, listen as on } from "./socket";

export function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return call<T>(cmd, args);
}

type Event<T> = { event: string; id: number; payload: T };

export function listen<T>(event: string, handler: (e: Event<T>) => void): Promise<() => void> {
  return Promise.resolve(on(event, handler as (e: Event<unknown>) => void));
}

export function once<T>(event: string, handler: (e: Event<T>) => void): Promise<() => void> {
  const off = on(event, (e) => {
    off();
    handler(e as Event<T>);
  });
  return Promise.resolve(off);
}

/** Only this page hears it: there are no other windows. */
export function emit(event: string, payload?: unknown): Promise<void> {
  dispatch(event, payload);
  return Promise.resolve();
}

export function emitTo(_target: unknown, event: string, payload?: unknown): Promise<void> {
  return emit(event, payload);
}

/** A window that isn't there: every method resolves and does nothing, and
 *  every `on…` listener never fires. */
function absent(label: string): unknown {
  return new Proxy(
    { label },
    {
      get(target, prop) {
        if (prop === "label") return target.label;
        if (prop === "then") return undefined;
        if (typeof prop === "string" && prop.startsWith("on")) return () => Promise.resolve(() => {});
        if (prop === "isFocused") return () => Promise.resolve(document.hasFocus());
        if (prop === "isVisible") return () => Promise.resolve(document.visibilityState === "visible");
        if (prop === "scaleFactor") return () => Promise.resolve(window.devicePixelRatio);
        // The home-screen app's badge: threads waiting on you (notify.ts).
        if (prop === "setBadgeCount") return (n?: number) => setAppBadge(n);
        return () => Promise.resolve(undefined);
      },
    },
  );
}

function setAppBadge(n?: number): Promise<void> {
  const nav = navigator as { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  const set = n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.();
  return (set ?? Promise.resolve()).catch(() => {});
}

export function getCurrentWindow() {
  return absent("main");
}

/** The app's other windows (Quick entry's): a page has none. */
export const Window = { getByLabel: (_label: string): Promise<null> => Promise.resolve(null) };

export function getCurrentWebview() {
  return absent("main");
}

export function getVersion(): Promise<string> {
  return call<string>("app_version");
}

export function homeDir(): Promise<string> {
  return call<string>("home_dir");
}
