// Whether ⌥ is being held in the reply box, so Send can show what ⌥↵ would
// do (steer.ts). Held means a moment down on its own: a quick ⌥ press, or ⌥
// on the way to another key, doesn't flicker the label. Any other key,
// leaving the box, the window or the app (macOS drops the key-up after ⌘⇥),
// lets it go.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/shared/native-chat/input/composer/use-native-chat-steer-chord-preview.ts
import { useEffect, useState, type RefObject } from "react";

const HOLD_MS = 150;

export function useChordHeld(root: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!enabled || !el) {
      setHeld(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let down = false;
    const release = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      down = false;
      setHeld(false);
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey) return release();
      if (e.repeat || down) return;
      down = true;
      timer = setTimeout(() => (document.hasFocus() ? setHeld(true) : release()), HOLD_MS);
    };
    const onUp = (e: KeyboardEvent) => e.key === "Alt" && release();
    const onHidden = () => document.visibilityState === "hidden" && release();
    el.addEventListener("keydown", onDown);
    el.addEventListener("keyup", onUp);
    el.addEventListener("focusout", release);
    el.addEventListener("compositionstart", release);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      release();
      el.removeEventListener("keydown", onDown);
      el.removeEventListener("keyup", onUp);
      el.removeEventListener("focusout", release);
      el.removeEventListener("compositionstart", release);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [enabled]);
  return held;
}
