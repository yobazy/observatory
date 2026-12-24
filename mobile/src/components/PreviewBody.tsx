// What the previewer (S81) draws for each kind of file it draws natively: a
// picture to pinch and zoom, a Markdown doc, a text file's numbered lines,
// a CSV as a table. In comment mode a tap says what a comment is about: a
// spot on the picture, a block of the doc, a line, a row. Pins sit on what
// each comment is on, numbered, grey once sent.
import { memo, useEffect, useMemo, useState } from "react";
import { FlatList, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { MockComment, Target } from "@shared/nebula/commentText";
import { parseBlocks, type Block } from "@/lib/markdown";
import { blockTarget, lineTarget, parseCsv, rowTarget, spotTarget } from "@/nebula/previewFiles";
import { BlockView, Markdown } from "./Markdown";
import { CodeLine } from "./CodeLine";
import { C, MONO, R, T } from "@/theme";

/** Which comments are on `t`, by their numbers. */
const numbersOn = (comments: MockComment[], t: Target) =>
  comments.flatMap((c, i) => (c.target.tag === t.tag && c.target.text === t.text && !c.target.at ? [{ n: i + 1, sent: c.sent }] : []));

export function PinDot({ n, sent, style }: { n: number; sent: boolean; style?: object }) {
  return (
    <View pointerEvents="none" style={[styles.pin, sent && styles.pinSent, style]}>
      <Text style={styles.pinText}>{n}</Text>
    </View>
  );
}

function Pins({ on }: { on: { n: number; sent: boolean }[] }) {
  if (!on.length) return null;
  return (
    <View style={styles.pins} pointerEvents="none">
      {on.map((p) => (
        <PinDot key={p.n} n={p.n} sent={p.sent} />
      ))}
    </View>
  );
}

/** A picture fitted to the screen, to pinch and zoom (iOS's scroll view
 *  zooms); in comment mode a tap is a spot on it. */
export function ImageView({
  uri,
  headers,
  comments,
  commenting,
  onPick,
}: {
  uri: string;
  headers: Record<string, string>;
  comments: MockComment[];
  commenting: boolean;
  onPick(t: Target): void;
}) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    const ok = (w: number, h: number) => live && setSize({ w, h });
    const bad = () => live && setFailed(true);
    if (Platform.OS === "web" || uri.startsWith("data:")) Image.getSize(uri, ok, bad);
    else Image.getSizeWithHeaders(uri, headers, ok, bad);
    return () => {
      live = false;
    };
    // The headers are the machine's token: the same for a picture's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri]);
  const scale = size && box.w ? Math.min(box.w / size.w, box.h / size.h) : 0;
  const w = size ? size.w * scale : 0;
  const h = size ? size.h * scale : 0;
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {failed ? (
        <Text style={styles.none}>Couldn't load the picture.</Text>
      ) : w > 0 ? (
        <ScrollView
          maximumZoomScale={6}
          minimumZoomScale={1}
          centerContent
          bouncesZoom
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ minWidth: box.w, minHeight: box.h, alignItems: "center", justifyContent: "center" }}
        >
          <Pressable
            disabled={!commenting}
            onPress={(e) => {
              // iOS says where in the view; the web build's event has it as the mouse's offset.
              const ne = e.nativeEvent as unknown as { locationX?: number; locationY?: number; offsetX?: number; offsetY?: number };
              const x = Number.isFinite(ne.locationX) ? ne.locationX : ne.offsetX;
              const y = Number.isFinite(ne.locationY) ? ne.locationY : ne.offsetY;
              if (Number.isFinite(x) && Number.isFinite(y)) onPick(spotTarget(x! / w, y! / h));
            }}
            style={{ width: w, height: h }}
            accessibilityLabel={commenting ? "Tap the spot to comment on" : "The picture"}
          >
            <Image source={{ uri, headers }} style={{ width: w, height: h }} resizeMode="contain" accessibilityIgnoresInvertColors />
            {comments.map((c, i) =>
              c.target.at ? <PinDot key={c.id} n={i + 1} sent={c.sent} style={{ position: "absolute", left: c.target.at.x * w - 12, top: c.target.at.y * h - 12 }} /> : null,
            )}
          </Pressable>
        </ScrollView>
      ) : (
        <Text style={styles.none}>Loading…</Text>
      )}
    </View>
  );
}

const blockText = (b: Block) => ("spans" in b ? b.spans.map((s) => s.text).join("") : b.kind === "code" ? b.text : "");

/** A Markdown doc as the app reads replies; in comment mode each block takes a tap. */
export const DocView = memo(function DocView({
  text,
  comments,
  commenting,
  onPick,
  bottom,
}: {
  text: string;
  comments: MockComment[];
  commenting: boolean;
  onPick(t: Target): void;
  bottom: number;
}) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  if (!commenting && !comments.length)
    return (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom }}>
        <Markdown text={text} />
      </ScrollView>
    );
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: bottom, gap: 8 }}>
      {blocks.map((b, i) => {
        const t = blockTarget({ kind: b.kind, level: b.kind === "heading" ? b.level : undefined, text: blockText(b) });
        return (
          <Pressable
            key={i}
            disabled={!commenting || b.kind === "rule"}
            onPress={() => onPick(t)}
            style={({ pressed }) => [styles.block, commenting && styles.blockTap, pressed && { backgroundColor: C.press }]}
            accessibilityLabel={commenting ? `Comment on: ${t.text}` : undefined}
          >
            <BlockView b={b} needs={false} />
            <Pins on={numbersOn(comments, t)} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

/** A text file's numbered lines; in comment mode a line takes a tap. */
export function TextView({
  text,
  path,
  comments,
  commenting,
  onPick,
  bottom,
}: {
  text: string;
  path: string;
  comments: MockComment[];
  commenting: boolean;
  onPick(t: Target): void;
  bottom: number;
}) {
  const lines = useMemo(() => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n"), [text]);
  const width = String(lines.length).length;
  return (
    <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ minWidth: "100%" }} showsHorizontalScrollIndicator={false}>
      <FlatList
        data={lines}
        keyExtractor={(_, i) => String(i)}
        initialNumToRender={80}
        contentContainerStyle={{ paddingVertical: 8, paddingBottom: bottom }}
        renderItem={({ item, index }) => {
          const t = lineTarget(index + 1, item);
          const on = numbersOn(comments, t);
          return (
            <Pressable disabled={!commenting} onPress={() => onPick(t)} style={({ pressed }) => [styles.line, pressed && { backgroundColor: C.press }]}>
              <CodeLine n={index + 1} text={item} path={path} width={width} />
              <Pins on={on} />
            </Pressable>
          );
        }}
      />
    </ScrollView>
  );
}

/** A CSV (or TSV) as a table; in comment mode a row takes a tap. */
export function CsvView({
  text,
  tab,
  comments,
  commenting,
  onPick,
  bottom,
}: {
  text: string;
  tab: boolean;
  comments: MockComment[];
  commenting: boolean;
  onPick(t: Target): void;
  bottom: number;
}) {
  const rows = useMemo(() => parseCsv(text, tab), [text, tab]);
  const cols = Math.max(0, ...rows.map((r) => r.length));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: bottom }}>
        {rows.map((r, i) => {
          const t = rowTarget(r);
          return (
            <Pressable
              key={i}
              disabled={!commenting || i === 0}
              onPress={() => onPick(t)}
              style={({ pressed }) => [styles.row, i === 0 && styles.head, pressed && { backgroundColor: C.press }]}
            >
              {Array.from({ length: cols }, (_, j) => (
                <Text key={j} style={[styles.cell, i === 0 && { fontWeight: "700", color: C.text }]} numberOfLines={2}>
                  {r[j] ?? ""}
                </Text>
              ))}
              <Pins on={numbersOn(comments, t)} />
            </Pressable>
          );
        })}
      </ScrollView>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  none: { color: C.faint, fontSize: T.small, padding: 16, textAlign: "center" },
  pin: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: C.night,
  },
  pinSent: { backgroundColor: C.idle },
  pinText: { color: C.accentInk, fontSize: T.caption, fontWeight: "800" },
  pins: { position: "absolute", right: 4, top: 2, flexDirection: "row", gap: 4 },
  block: { borderRadius: R.row, paddingVertical: 4, paddingHorizontal: 6, paddingRight: 30 },
  blockTap: { borderWidth: 1, borderColor: C.line, borderStyle: "dashed" },
  line: { paddingRight: 30 },
  row: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, paddingRight: 30 },
  head: { backgroundColor: C.panel },
  cell: { width: 140, color: C.muted, fontSize: T.note, fontFamily: MONO, paddingVertical: 8, paddingHorizontal: 8 },
});
