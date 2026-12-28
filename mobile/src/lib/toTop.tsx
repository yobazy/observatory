// A tap on the tab you're on takes its list back to the top, as iOS's do
// (a chat, whose list is upside down, to its newest).
import { useMemo, useRef, type RefObject } from "react";
import { Platform } from "react-native";
import { useScrollToTop } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** iOS's bar with its title large, under the status bar. */
const LARGE_BAR = 54 + 52;
type Scrolls = { scrollToOffset?(to: { offset: number; animated: boolean }): void; getScrollResponder?(): { scrollTo(to: { y: number; animated: boolean }): void } | null; scrollTo?(to: { y: number; animated: boolean }): void };

/** Goes beside the list (a ScrollView, FlatList or SectionList). Its own
 *  component, drawing nothing: the hook hears every tab switch, and called in
 *  a screen it draws that whole screen again each time, in front or not.
 *  `chat`: an upside down list, with no large title over it. */
export function ToTop({ list, chat = false }: { list: RefObject<unknown>; chat?: boolean }) {
  const top = useSafeAreaInsets().top;
  const over = Platform.OS === "ios" && !chat ? top + LARGE_BAR : 0;
  const at = useRef(over);
  at.current = over;
  // To where the title is large again: the top of the list is under the bar.
  const target = useMemo(
    () => ({
      get current() {
        const l = list.current as Scrolls | null;
        return {
          scrollToTop() {
            const y = -at.current;
            if (l?.scrollToOffset) l.scrollToOffset({ offset: y, animated: true });
            else (l?.getScrollResponder?.() ?? l)?.scrollTo?.({ y, animated: true });
          },
        };
      },
    }),
    [list],
  );
  useScrollToTop(target as Parameters<typeof useScrollToTop>[0]);
  return null;
}
