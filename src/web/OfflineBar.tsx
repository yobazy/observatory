// The bar that says the hub is out of reach (S54): while the socket to
// `observatory serve` has been down for a few seconds, a slim bar at the top
// says "Can't reach pc · Retrying", and a tap tries again at once. The page
// itself still paints from the service worker's copy (sw.js).
import { useEffect, useState } from "react";
import { invoke } from "./tauri";
import { listen, retryNow, socketUp, SOCKET_EVENT } from "./socket";
import "./offline.css";

/** Down this long before the bar shows: a blip on a phone waking isn't news. */
export const GRACE_MS = 3000;
const NAME_KEY = "observatory.machineName";

/** The hub's name as last heard, for when it can't be asked. */
export function hubName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || "the hub";
  } catch {
    return "the hub";
  }
}

export function OfflineBar() {
  const [down, setDown] = useState(false);
  const [name, setName] = useState(hubName);
  const [trying, setTrying] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const update = (up: boolean | null) => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (up === false) timer = setTimeout(() => setDown(true), GRACE_MS);
      else if (up) {
        setDown(false);
        // The name for next time, which may be a time the hub is out of reach.
        void invoke<{ here: string }>("machines").then(
          (m) => {
            setName(m.here);
            try {
              localStorage.setItem(NAME_KEY, m.here);
            } catch {
              // Private mode: the name is just for this visit.
            }
          },
          () => {},
        );
      }
    };
    update(socketUp());
    const off = listen(SOCKET_EVENT, (e) => update((e.payload as { up: boolean }).up));
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!down) return null;
  const retry = () => {
    setTrying(true);
    setTimeout(() => setTrying(false), 1200);
    retryNow();
  };
  return (
    <button type="button" className="offline-bar" onClick={retry} aria-live="polite">
      <i className="offline-dot" aria-hidden />
      Can't reach {name} · {trying ? "Trying now…" : "Retrying"}
    </button>
  );
}
