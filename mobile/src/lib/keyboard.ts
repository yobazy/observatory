// Whether the keyboard is up: the tab bar and ＋ step aside for it, and a
// panel at a screen's foot drops the home indicator's room while it sits on
// the keyboard instead.
import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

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
