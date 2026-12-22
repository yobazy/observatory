// Whether the keyboard is up: the tab bar and ＋ step aside for it, and a
// panel at a screen's foot drops the home indicator's room while it sits on
// the keyboard instead.
import { use, useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";

export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => setUp(true));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return up;
}

/** How far the keyboard reaches up the screen, for what must stay above it. */
export function useKeyboardHeight(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", (e) => setH(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return h;
}

/** What's above a screen's KeyboardAvoidingView: its header, as tall as it
 *  is on this phone. A guess that's short leaves the reply box that much
 *  under the keyboard. */
export function useHeaderOffset(): number {
  const header = use(HeaderHeightContext) ?? 0;
  return Platform.OS === "ios" ? header : 0;
}
