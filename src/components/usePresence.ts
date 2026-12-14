// Something its parent keeps with an `open` flag, given the time to leave:
// on closing it stays mounted with data-state="closing" for --t-exit, then
// goes. Its CSS moves it with transitions (and @starting-style coming in),
// so opening again mid-exit turns it back from wherever it had got to.
// Things mounted outright use useExit.ts instead.
import { useEffect, useState } from "react";
import { T } from "../nebula/motion";

export function usePresence(open: boolean, ms: number = T.exit): { mounted: boolean; state: "open" | "closing" } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) return setMounted(true);
    const t = window.setTimeout(() => setMounted(false), ms);
    return () => window.clearTimeout(t);
  }, [open, ms]);
  return { mounted: open || mounted, state: open ? "open" : "closing" };
}
