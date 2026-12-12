// Now, ticking when the soonest reset countdown on screen changes its
// minute (or hour, while more than a day is left), as the desktop's do.
import { useEffect, useState } from "react";
import { resetTimes, type LimitsReport } from "@shared/nebula/planLimits";
import { nextTick } from "@shared/nebula/resets";

export function useNow(report: LimitsReport | null): number {
  const [now, setNow] = useState(() => Date.now());
  const key = resetTimes(report).join(",");
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), nextTick(key ? key.split(",").map(Number) : [], Date.now()));
    return () => clearTimeout(t);
  }, [key, now]);
  return now;
}
