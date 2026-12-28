// A table in a reply, drawn as one: its columns as wide as what's in them, up
// to a point, past which a cell wraps; wider than the screen, it scrolls
// sideways. A long press on the reply copies it as it was written.
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import type { ReactNode } from "react";
import type { Block, Span } from "@/lib/markdown";
import { columnWidths } from "@/lib/tableWidths";
import { C, R } from "@/theme";

export function Table({ b, cell }: { b: Extract<Block, { kind: "table" }>; cell(spans: Span[], how: { head: boolean; right: boolean }): ReactNode }) {
  const { fontScale } = useWindowDimensions();
  const widths = columnWidths([b.head, ...b.rows], fontScale);
  const row = (cells: Span[][], key: number, head: boolean) => (
    <View key={key} style={[styles.row, head ? styles.head : key > 0 && styles.line]}>
      {widths.map((width, i) => (
        <View key={i} style={[styles.cell, { width }]}>
          {cells[i]?.length ? cell(cells[i], { head, right: b.right[i] ?? false }) : null}
        </View>
      ))}
    </View>
  );
  return (
    <ScrollView horizontal style={styles.box} showsHorizontalScrollIndicator={false} accessibilityLabel={`Table, ${b.rows.length} rows`}>
      <View>
        {row(b.head, -1, true)}
        {b.rows.map((r, i) => row(r, i, false))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // As tall as its rows, as a block of code is (Markdown.tsx).
  box: { flexGrow: 0, flexShrink: 0, backgroundColor: C.term, borderRadius: R.row, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  row: { flexDirection: "row", paddingHorizontal: 4 },
  head: { borderBottomWidth: 1, borderBottomColor: C.line },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  cell: { paddingHorizontal: 8, paddingVertical: 7, justifyContent: "center" },
});
