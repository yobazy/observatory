import { useEffect, useRef, useState } from "react";

/** How long the dots wait for a reply once its thread is done. */
export const LINGER_MS = 1_200;

/** `on`, and on for a moment after it goes: a thread is done a beat before
 *  its reply is read, and the dots stay for it to grow out of. Off as the
 *  next entry (`at`) comes, or when none has in time. */
export function useLinger(on: boolean, at: number | null | undefined): boolean {
  const was = useRef({ on, at });
  const [held, setHeld] = useState<{ at: typeof at } | null>(null);
  // Decided as it's drawn, so there's no draw without them between.
  let now = held;
  if (was.current.on && !on && was.current.at === at) now = { at };
  if (on || (now && now.at !== at)) now = null;
  if (now !== held) setHeld(now);
  was.current = { on, at };
  useEffect(() => {
    if (!held) return;
    const t = setTimeout(() => setHeld(null), LINGER_MS);
    return () => clearTimeout(t);
  }, [held]);
  return on || !!now;
}
