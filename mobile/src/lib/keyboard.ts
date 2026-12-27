// Whether the keyboard is up: the tab bar and ＋ step aside for it, and a
// panel at a screen's foot drops the home indicator's room while it sits on
// the keyboard instead.
import { use, useEffect, useState } from "react";
import { Keyboard, Platform, type KeyboardEvent } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";

/** `along`: what changes size for it (a reply box dropping the home
 *  indicator's room) does so on the keyboard's own curve, as the screen's
 *  KeyboardAvoidingView does, instead of jumping before it. */
export function useKeyboardUp(along = false): boolean {
  const [up, setUp] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const move = (to: boolean, e: KeyboardEvent) => {
      if (along && Platform.OS === "ios") Keyboard.scheduleLayoutAnimation(e);
      setUp(to);
    };
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => move(true, e));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", (e) => move(false, e));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [along]);
  return up;
}

/** How far the keyboard reaches up the screen, for what must stay above it,
 *  from where it is already. `along`: as useKeyboardUp's. Not `on`, it's 0
 *  and nothing is asked to move. */
export function useKeyboardHeight(along = false, on = true): number {
  const [h, setH] = useState(() => (on ? (Keyboard.metrics?.()?.height ?? 0) : 0));
  useEffect(() => {
    if (!on) return setH(0);
    const move = (to: number, e: KeyboardEvent) => {
      if (along && Platform.OS === "ios") Keyboard.scheduleLayoutAnimation(e);
      setH(to);
    };
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => move(e.endCoordinates.height, e));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", (e) => move(0, e));
    // It was on its way as this was first drawn, and that word went by.
    const up = Keyboard.addListener("keyboardDidShow", (e) => setH(e.endCoordinates.height));
    const down = Keyboard.addListener("keyboardDidHide", () => setH(0));
    return () => {
      show.remove();
      hide.remove();
      up.remove();
      down.remove();
    };
  }, [along, on]);
  return h;
}

/** What's above a screen's KeyboardAvoidingView: its header, as tall as it
 *  is on this phone. A guess that's short leaves the reply box that much
 *  under the keyboard. */
export function useHeaderOffset(): number {
  const header = use(HeaderHeightContext) ?? 0;
  return Platform.OS === "ios" ? header : 0;
}
