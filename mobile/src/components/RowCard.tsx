// A row of a grouped list: a card's rounded ends on the first and last, a
// hairline between the rest.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { C, R } from "@/theme";

export function RowCard({ first, last, inset = 38, children }: { first: boolean; last: boolean; /** Where the hairline starts: under the words. */ inset?: number; children: ReactNode }) {
  return (
    <View style={[styles.card, first && styles.top, last && styles.bottom]}>
      {first ? null : <View style={[styles.sep, { marginLeft: inset }]} />}
      {children}
    </View>
  );
}

const EDGE = StyleSheet.hairlineWidth;

const styles = StyleSheet.create({
  // Edged, as a panel is a shade off the night behind it.
  card: { marginHorizontal: 16, backgroundColor: C.panel, overflow: "hidden", borderColor: C.line, borderLeftWidth: EDGE, borderRightWidth: EDGE },
  top: { borderTopWidth: EDGE, borderTopLeftRadius: R.card, borderTopRightRadius: R.card },
  bottom: { borderBottomWidth: EDGE, borderBottomLeftRadius: R.card, borderBottomRightRadius: R.card },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line },
});
