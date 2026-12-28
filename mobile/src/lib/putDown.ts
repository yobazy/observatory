// A box with the keyboard, or with the mic on, isn't to be swapped away for a
// question or a card: it says so, and a beat after it's put down, so a tap on
// Send that takes the focus still lands.
import { useEffect, useState } from "react";

const PUT_DOWN_MS = 200;

export function useWriting(tell?: (on: boolean) => void) {
  const [focused, onFocused] = useState(false);
  const [mic, onMic] = useState(false);
  const busy = focused || mic;
  useEffect(() => {
    if (busy) return tell?.(true);
    const t = setTimeout(() => tell?.(false), PUT_DOWN_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);
  // Gone itself, nothing is written in it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => tell?.(false), []);
  return { mic, onFocused, onMic };
}
