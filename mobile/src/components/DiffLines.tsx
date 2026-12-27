// A changed file's lines, scrolling sideways as one. A big diff comes a part
// at a time, and of what's come only the lines near the screen are drawn:
// all of them at once would hold the app still while they're laid out, more
// with each part. A fade at its side says there's more of a line that way.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Dimensions, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import type { DiffFile } from "@shared/nebula/diffParse";
import { alpha } from "@/lib/colors";
import { haptic } from "@/lib/haptics";
import { native } from "@/lib/motion";
import { DIFF_PART, near, runsOf, step, type Near } from "@/lib/diffRuns";
import { C, MONO, T } from "@/theme";
import { Button } from "./Button";
import { CodeLine } from "./CodeLine";

/** A line's height at the usual text size (CodeLine's). */
const LINE = 19;
/** How wide the fade is, and how much more there has to be for one. */
const FADE = 28;

/** The page's scrolling, told to the diffs in it. */
export class Scrolls {
  private readonly all = new Set<() => void>();
  readonly tell = () => this.all.forEach((f) => f());
  on(f: () => void) {
    this.all.add(f);
    return () => void this.all.delete(f);
  }
}

type Line = { hunk: string } | { line: DiffFile["hunks"][number]["lines"][number] };

/** Some of its lines together, drawn or as much room as they take. */
const Run = memo(function Run({ lines, path, width, shown, guess }: { lines: Line[]; path: string; width: number; shown: boolean; guess: number }) {
  const tall = useRef(0);
  const onLayout = useCallback((e: LayoutChangeEvent) => void (tall.current = e.nativeEvent.layout.height), []);
  if (!shown) return <View style={{ height: tall.current || guess }} />;
  return (
    <View onLayout={onLayout}>
      {lines.map((x, i) =>
        "hunk" in x ? (
          <Text key={i} style={styles.hunk} numberOfLines={1}>
            {x.hunk}
          </Text>
        ) : (
          <CodeLine key={i} n={x.line.new ?? x.line.old ?? ""} text={x.line.text} path={path} mark={x.line.kind} width={width} />
        ),
      )}
    </View>
  );
});

export const DiffLines = memo(function DiffLines({ path, hunks, scrolls }: { path: string; hunks: DiffFile["hunks"]; scrolls: Scrolls }) {
  const [most, setMost] = useState(DIFF_PART);
  const lines = useMemo<Line[]>(() => hunks.flatMap((h) => [{ hunk: h.header }, ...h.lines.map((l) => ({ line: l }))]), [hunks]);
  const width = useMemo(() => String(hunks.reduce((m, h) => h.lines.reduce((n, l) => Math.max(n, l.new ?? l.old ?? 0), m), 1)).length, [hunks]);
  const { fontScale } = useWindowDimensions();
  const runs = useMemo(() => runsOf(lines), [lines]);
  const count = Math.ceil(Math.min(most, lines.length) / runs.size);
  const runTall = runs.size * LINE * fontScale;
  // Which of them are near the screen, as the page scrolls. One step is drawn
  // before the next is asked for, and a frame goes by between them.
  const [at, setAt] = useState<Near>({ from: 0, to: 2 });
  const box = useRef<React.ComponentRef<typeof View>>(null);
  useEffect(() => {
    let asked = false;
    const look = () => {
      if (asked) return;
      box.current?.measureInWindow((_x, y, _w, h) => {
        if (!h || asked) return;
        const screen = Dimensions.get("window").height;
        const next = step(at, near(y, screen, runTall, count), near(y, screen, runTall, count, 0));
        if (at.from === next.from && at.to === next.to) return;
        asked = true;
        setAt(next);
      });
    };
    const frame = requestAnimationFrame(look);
    const off = scrolls.on(look);
    return () => {
      cancelAnimationFrame(frame);
      off();
    };
  }, [scrolls, runTall, count, at]);

  // The widest line holds the width while it isn't drawn itself, so what's
  // scrolled sideways stays put.
  const widest = useMemo(() => lines.slice(0, most).reduce((w, x) => ("line" in x && x.line.text.length > w.length ? x.line.text : w), ""), [lines, most]);

  // The fade goes as the end of the widest line comes in.
  const x = useRef(new Animated.Value(0)).current;
  const [wide, setWide] = useState({ box: 0, all: 0 });
  const more = wide.box ? Math.round(wide.all - wide.box) : 0;
  const onScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { x } } }], { useNativeDriver: native }), [x]);
  const left = lines.length - most;
  return (
    <>
      <View ref={box} collapsable={false} style={styles.clip}>
        <Animated.ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ minWidth: "100%" }}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onLayout={(e: LayoutChangeEvent) => {
            const w = e.nativeEvent.layout.width;
            setWide((s) => ({ ...s, box: w }));
          }}
          onContentSizeChange={(w: number) => setWide((s) => (s.all === w ? s : { ...s, all: w }))}
        >
          <View style={{ paddingVertical: 6, flexGrow: 1 }}>
            <View style={styles.widest} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <CodeLine n="" text={widest} path="" mark="ctx" width={width} />
            </View>
            {runs.all.slice(0, count).map((run, i) => (
              <Run key={i} lines={run} path={path} width={width} shown={i >= at.from && i <= at.to} guess={run.length * LINE * fontScale} />
            ))}
          </View>
        </Animated.ScrollView>
        {more > 1 ? <Animated.View pointerEvents="none" style={[styles.fade, { opacity: x.interpolate({ inputRange: [Math.max(0, more - FADE), more], outputRange: [1, 0], extrapolate: "clamp" }) }]} /> : null}
      </View>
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
  clip: { overflow: "hidden" },
  widest: { height: 0, overflow: "hidden" },
  fade: { position: "absolute", top: 0, bottom: 0, right: 0, width: FADE, experimental_backgroundImage: `linear-gradient(to right, ${alpha(C.term, 0)}, ${C.term})` },
});
