// Reading back in a chat (its list is upside down, the newest at the foot).
// Away from the foot, what comes in under you leaves what you're reading where
// it is, and a button says there's something newer. At the foot nothing's
// held: the newest is what you're there for.
import { useCallback, useRef, useState, type RefObject } from "react";
import { StyleSheet, Text, type FlatList, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Appear, Press } from "@/components/Motion";
import { Glyph } from "@/components/icons";
import { C, R, T, TAP } from "@/theme";
import { haptic } from "./haptics";
import { stillNow } from "./motion";
import { KEEP_PLACE } from "./steady";

/** This far up from the foot, in points, you're reading back. */
const BACK = 80;

/** `newest`: what tells the chat's newest row, as it says now, from another. `list` goes on the FlatList. */
export function useReadBack(newest: string | undefined) {
  const [back, setBack] = useState(false);
  /** The same, for what asks between draws (the rows' glide). */
  const reading = useRef(false);
  const left = useRef(newest);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const now = e.nativeEvent.contentOffset.y > BACK;
    if (now === reading.current) return;
    reading.current = now;
    setBack(now);
  }, []);
  if (!back) left.current = newest;
  return { reading, news: back && newest !== left.current, list: { onScroll, maintainVisibleContentPosition: back ? KEEP_PLACE : undefined } };
}

/** Over the chat's foot, when something came in while you read back. */
export function NewestButton({ list }: { list: RefObject<FlatList | null> }) {
  return (
    <Appear style={styles.at}>
      <Press
        onPress={() => {
          haptic.tap();
          list.current?.scrollToOffset({ offset: 0, animated: !stillNow() });
        }}
        accessibilityRole="button"
        accessibilityLabel="Go to the newest message"
        style={styles.pill}
      >
        <Text style={styles.text}>Newest</Text>
        <Glyph id="down" color={C.accent} size={13} />
      </Press>
    </Appear>
  );
}

const styles = StyleSheet.create({
  at: { position: "absolute", bottom: 10, alignSelf: "center" },
  pill: { minHeight: TAP, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  text: { color: C.text, fontSize: T.label, fontWeight: "600" },
});
