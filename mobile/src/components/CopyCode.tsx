// At a code box's top right: all of it to the clipboard, a tick for a moment
// once it's there.
import { useEffect, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { Pressable, StyleSheet } from "react-native";
import { haptic } from "@/lib/haptics";
import { C, R } from "@/theme";
import { Glyph } from "./icons";
import { Swap } from "./Motion";

export function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1_600);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        void Clipboard.setStringAsync(text).then(() => setDone(true));
      }}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      style={({ pressed }) => [styles.copy, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={done ? "Copied" : "Copy the code"}
    >
      <Swap k={done ? "done" : "copy"}>
        <Glyph id={done ? "check" : "copy"} color={done ? C.done : C.faint} size={14} bg={C.term} />
      </Swap>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  copy: { position: "absolute", top: 0, right: 0, width: 38, height: 36, borderRadius: R.row, alignItems: "center", justifyContent: "center", backgroundColor: C.term },
});
