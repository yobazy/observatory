// One line of code: its number, then its text coloured (syntax.ts).
import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { tokenize, type TokKind } from "@/lib/syntax";
import { C, MONO, T } from "@/theme";
import { alpha } from "@/lib/colors";

// A changed line's wash, in the theme's own added and removed colors.
const ADD_BG = alpha(C.done, 0.12);
const DEL_BG = alpha(C.error, 0.13);
export const KIND_COLOR: Record<TokKind, string> = { plain: C.text, kw: C.running, str: C.done, com: C.faint, num: C.amber };

export const CodeLine = memo(function CodeLine({
  n,
  text,
  path,
  mark,
  width = 4,
}: {
  n: number | string;
  text: string;
  path: string;
  /** A diff line's side: added, removed or context. */
  mark?: "add" | "del" | "ctx";
  width?: number;
}) {
  const bg = mark === "add" ? ADD_BG : mark === "del" ? DEL_BG : undefined;
  return (
    <View style={[styles.row, bg ? { backgroundColor: bg } : null]}>
      <Text style={[styles.num, { width: width * 8.4 }]}>{n}</Text>
      {mark && <Text style={[styles.sign, { color: mark === "add" ? C.done : mark === "del" ? C.error : C.faint }]}>{mark === "add" ? "+" : mark === "del" ? "−" : " "}</Text>}
      <Text style={styles.code}>
        {tokenize(text.replace(/\t/g, "  "), path).map((t, i) => (
          <Text key={i} style={{ color: KIND_COLOR[t.kind] }}>
            {t.text}
          </Text>
        ))}
        {text ? "" : " "}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingRight: 16 },
  num: { color: C.faint, fontFamily: MONO, fontSize: T.caption, lineHeight: 19, textAlign: "right", marginRight: 10 },
  sign: { fontFamily: MONO, fontSize: T.caption, lineHeight: 19, width: 12 },
  code: { fontFamily: MONO, fontSize: T.caption, lineHeight: 19, color: C.text },
});
