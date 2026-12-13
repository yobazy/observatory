// The service worker (web/public/sw.js, S54 and S45), registered only in the
// web build: the Mac app's webview has no use for one. It keeps the app
// shell so a reopen paints at once, and shows the hub's pushes.
import { IS_WEB } from "./platform";

export function registerServiceWorker() {
  if (!IS_WEB || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(
      // A new sw.js, when there is one, takes over at the next open.
      (reg) => void reg.update().catch(() => {}),
      (e) => console.warn("[web] service worker", e),
    );
  });
}
