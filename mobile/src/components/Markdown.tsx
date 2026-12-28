// An agent's reply drawn natively from markdown.ts's blocks: headings,
// lists, quotes, and code in a scrolling monospace box.
import { memo, useMemo } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { parseBlocks, parseInline, type Block, type Span } from "@/lib/markdown";
import { splitReason } from "@shared/nebula/needsYouWhy";
import { C, MONO, R, T } from "@/theme";

function Spans({ spans }: { spans: Span[] }) {
  return (
    <>
      {spans.map((s, i) => (
        <Text
          key={i}
          onPress={s.href ? () => void Linking.openURL(s.href!).catch(() => {}) : undefined}
          style={[
            s.bold && styles.bold,
            s.italic && styles.italic,
            s.strike && styles.strike,
            s.code && styles.inlineCode,
            s.href ? styles.link : null,
          ]}
        >
          {s.text}
        </Text>
      ))}
    </>
  );
}

/** Under a "Needs you" heading, each item's action, then why only you can
 *  do it, muted (the rule the app's prompts carry, needsYouWhy.ts). */
function NeedsYouItem({ spans }: { spans: Span[] }) {
  const text = spans.map((s) => (s.code ? `\`${s.text}\`` : s.text)).join("");
  const r = splitReason(text);
  if (!r) return <Spans spans={spans} />;
  return (
    <>
      <Spans spans={parseInline(r.action)} />
      <Text style={{ color: C.faint }}>
        {/^because\s/i.test(r.reason) ? " " : " — "}
        <Spans spans={parseInline(r.reason)} />
      </Text>
    </>
  );
}

export function BlockView({ b, needs }: { b: Block; needs: boolean }) {
  switch (b.kind) {
    case "heading":
      return (
        <Text style={[styles.p, styles.heading, b.level <= 2 && styles.h1]}>
          <Spans spans={b.spans} />
        </Text>
      );
    case "para":
      return (
        <Text style={styles.p} selectable>
          <Spans spans={b.spans} />
        </Text>
      );
    case "item":
      return (
        <View style={[styles.item, { paddingLeft: 4 + b.depth * 16 }]}>
          <Text style={[styles.p, styles.marker]}>{b.checked === undefined ? b.marker : b.checked ? "☑" : "☐"}</Text>
          <Text style={[styles.p, styles.itemText]} selectable>
            {needs ? <NeedsYouItem spans={b.spans} /> : <Spans spans={b.spans} />}
          </Text>
        </View>
      );
    case "quote":
      return (
        <View style={styles.quote}>
          <Text style={[styles.p, { color: C.muted }]}>
            <Spans spans={b.spans} />
          </Text>
        </View>
      );
    case "code":
      return (
        <ScrollView horizontal style={styles.code} contentContainerStyle={{ padding: 10 }} showsHorizontalScrollIndicator={false}>
          <Text style={styles.codeText} selectable>
            {b.text}
          </Text>
        </ScrollView>
      );
    case "rule":
      return <View style={styles.rule} />;
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  const underNeedsYou = useMemo(() => {
    let on = false;
    return blocks.map((b) => {
      if (b.kind === "heading") on = /needs you/i.test(b.spans.map((s) => s.text).join(""));
      return on;
    });
  }, [blocks]);
  return (
    <View style={{ gap: 8 }}>
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} needs={underNeedsYou[i]} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  p: { color: C.text, fontSize: T.body, lineHeight: 23 },
  heading: { fontWeight: "700", marginTop: 4 },
  h1: { fontSize: T.chevron },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through", color: C.muted },
  inlineCode: { fontFamily: MONO, fontSize: T.small, color: C.accent, backgroundColor: C.raised },
  link: { color: C.running, textDecorationLine: "underline" },
  item: { flexDirection: "row", gap: 8 },
  // Its own width first, then what the row leaves: with `flex: 1` it counts as
  // no width at all, and a bubble sized to a list shrank to the bullets.
  itemText: { flexGrow: 1, flexShrink: 1 },
  marker: { color: C.faint, minWidth: 14 },
  quote: { borderLeftWidth: 3, borderLeftColor: C.raised, paddingLeft: 10 },
  // As tall as its lines: a ScrollView grows by default, and in a bubble sized
  // to what's in it that made a table thousands of points tall.
  code: { flexGrow: 0, flexShrink: 0, backgroundColor: C.term, borderRadius: R.row, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  codeText: { fontFamily: MONO, fontSize: T.note, lineHeight: 19, color: C.text },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginVertical: 6 },
});
