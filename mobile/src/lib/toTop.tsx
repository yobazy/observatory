// A tap on the tab you're on takes its list back to the top, as iOS's do
// (a chat, whose list is upside down, to its newest).
import type { RefObject } from "react";
import { useScrollToTop } from "expo-router";

/** Goes beside the list (a ScrollView, FlatList or SectionList). Its own
 *  component, drawing nothing: the hook hears every tab switch, and called in
 *  a screen it draws that whole screen again each time, in front or not. */
export function ToTop({ list }: { list: RefObject<unknown> }) {
  useScrollToTop(list as Parameters<typeof useScrollToTop>[0]);
  return null;
}
