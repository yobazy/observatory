// A block's words as they were written (blockText.ts): only code, bold and,
// where nothing is sent back, a web link mean anything.
import { Linking, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import type { ReactNode } from "react";
import { wordsOf } from "@shared/nebula/blockText";
import { C, LH, MONO, R, T } from "@/theme";

export function Words({ text, links, style }: { text: string; links?: boolean; style?: StyleProp<TextStyle> }) {
  return (
    <Text style={style}>
      {wordsOf(text, links).map((w, i) =>
        w.href ? (
          <Text key={i} style={styles.link} accessibilityRole="link" onPress={() => void Linking.openURL(w.href!).catch(() => {})}>
            {w.text}
          </Text>
        ) : (
          <Text key={i} style={w.as === "code" ? styles.code : w.as === "bold" ? styles.bold : null}>
            {w.text}
          </Text>
        ),
      )}
    </Text>
  );
}

/** A block's frame: its title, a word or button beside it, and what's in it. */
export function Frame({ title, links, aside, label, children }: { title: string; links?: boolean; aside?: ReactNode; label: string; children: ReactNode }) {
  return (
    <View style={styles.frame} accessibilityLabel={title || label}>
      {title || aside ? (
        <View style={styles.head}>
          {title ? <Words text={title} links={links} style={styles.title} /> : <View style={{ flex: 1 }} />}
          {aside}
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // The bubble's width, however little is in it.
  frame: { minWidth: "100%", gap: 10, padding: 12, borderRadius: R.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, backgroundColor: C.panel },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  title: { flex: 1, color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  code: { fontFamily: MONO, fontSize: T.note, color: C.accent },
  bold: { fontWeight: "700" },
  link: { color: C.running, textDecorationLine: "underline" },
});
