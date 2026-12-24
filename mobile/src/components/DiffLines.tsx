// A changed file's lines, scrolling sideways as one. A big diff comes a part
// at a time: every line of it at once would hold the app still while it's
// laid out.
import { memo, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { DiffFile } from "@shared/nebula/diffParse";
import { haptic } from "@/lib/haptics";
import { C, MONO, T } from "@/theme";
import { Button } from "./Button";
import { CodeLine } from "./CodeLine";

/** Lines at first, and with each "Show more". */
export const DIFF_PART = 160;

export const DiffLines = memo(function DiffLines({ path, hunks }: { path: string; hunks: DiffFile["hunks"] }) {
  const [most, setMost] = useState(DIFF_PART);
  const lines = useMemo(() => hunks.flatMap((h) => [{ hunk: h.header }, ...h.lines.map((l) => ({ line: l }))]), [hunks]);
  const width = useMemo(() => String(hunks.reduce((m, h) => h.lines.reduce((n, l) => Math.max(n, l.new ?? l.old ?? 0), m), 1)).length, [hunks]);
  const left = lines.length - most;
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ minWidth: "100%" }}>
        <View style={{ paddingVertical: 6, flexGrow: 1 }}>
          {lines.slice(0, most).map((x, i) =>
            "hunk" in x ? (
              <Text key={i} style={styles.hunk}>
                {x.hunk}
              </Text>
            ) : (
              <CodeLine key={i} n={x.line.new ?? x.line.old ?? ""} text={x.line.text} path={path} mark={x.line.kind} width={width} />
            ),
          )}
        </View>
      </ScrollView>
      {left > 0 ? (
        <Button
          small
          kind="plain"
          label={`Show ${Math.min(left, DIFF_PART)} more of ${left} lines`}
          onPress={() => {
            haptic.tap();
            setMost((n) => n + DIFF_PART);
          }}
          style={styles.more}
        />
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  hunk: { color: C.running, fontFamily: MONO, fontSize: T.caption, paddingHorizontal: 10, paddingVertical: 4 },
  more: { margin: 10 },
});
