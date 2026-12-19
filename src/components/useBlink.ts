import { useEffect, useState } from "react";
import type { FaceFrame } from "../nebula/leadChat";

/** The face's frame: sitting, with a blink now and then. */
export function useBlink(on: boolean): FaceFrame {
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (!on) return;
    let t: number;
    const next = () => {
      t = window.setTimeout(
        () => {
          setBlink(true);
          t = window.setTimeout(() => {
            setBlink(false);
            next();
          }, 150);
        },
        2600 + Math.random() * 2400,
      );
    };
    next();
    return () => {
      clearTimeout(t);
      setBlink(false);
    };
  }, [on]);
  return blink ? "blink" : "sit";
}
