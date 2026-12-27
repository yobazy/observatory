// Whether a pushed screen has slid in. Drawing a conversation holds
// the app for up to a quarter of a second, and it's often read while the
// screen still slides: shown a moment later, the slide is never caught by it.
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { useNavigation } from "expo-router";

/** By now the slide is there, to the eye, in ms: iOS says so only once its
 *  last few points have settled, a while later, and with no slide not at all. */
const THERE_MS = 320;

/** `slides`: false for a tab, and what else is there at once. */
export function useSettled(slides = true): boolean {
  const nav = useNavigation();
  const [settled, setSettled] = useState(!slides || Platform.OS === "web");
  useEffect(() => {
    if (settled) return;
    const done = () => setSettled(true);
    const t = setTimeout(done, THERE_MS);
    const off = nav.addListener("transitionEnd" as never, ((e: { data?: { closing?: boolean } }) => {
      if (!e.data?.closing) done();
    }) as never);
    return () => {
      clearTimeout(t);
      off();
    };
  }, [nav, settled]);
  return settled;
}
