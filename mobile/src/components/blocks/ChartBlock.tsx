// A few numbers as bars, each with its number, or as a line to drag a finger
// along, with a table of them all. Drawn with plain views: a line is a thin
// strip from each point to the next, so it needs nothing native.
import { useMemo, useState } from "react";
import { StyleSheet, Text, View, type GestureResponderEvent } from "react-native";
import { barAt, sayChart, ticksOf, withUnit, type Chart } from "@shared/nebula/blockChart";
import { C, isLight, LH, SLOP, T } from "@/theme";
import { haptic } from "@/lib/haptics";
import { Press } from "../Motion";
import { Frame } from "./Words";

/** The desktop's series colors (blocks.css). */
const INK = isLight ? ["#338ced", "#e76624", "#00a888"] : ["#257de0", "#f47230", "#00b894"];

export function ChartBlock({ chart: c }: { chart: Chart }) {
  const [table, setTable] = useState(false);
  const line = c.as === "line";
  return (
    <Frame
      title={c.title}
      links
      label="Chart"
      aside={
        line ? (
          <Press onPress={() => (haptic.tap(), setTable(!table))} hitSlop={SLOP} accessibilityRole="button" accessibilityLabel={table ? "Show the line" : "Show a table"}>
            <Text style={styles.toggle}>{table ? "Line" : "Table"}</Text>
          </Press>
        ) : null
      }
    >
      {c.series.length > 0 && !table ? (
        <View style={styles.legend}>
          {c.series.map((s, i) => (
            <View key={s} style={styles.key}>
              <View style={[styles.swatch, { backgroundColor: INK[i] }]} />
              <Text style={styles.note}>{s}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {table ? <Numbers c={c} /> : line ? <Line c={c} /> : <Bars c={c} />}
    </Frame>
  );
}

function Bars({ c }: { c: Chart }) {
  return (
    <View style={styles.bars}>
      {c.points.map((p, i) => (
        <View key={i} style={styles.bar} accessible accessibilityLabel={`${p.label}: ${p.said.map((v, j) => (c.series[j] ? `${c.series[j]} ${v}` : v)).join(", ")}`}>
          {/* The label and one number share a line, the bar has the width. */}
          <View style={styles.barHead}>
            <Text style={styles.barLabel}>{p.label}</Text>
            {p.values.length === 1 ? <Text style={styles.value}>{p.said[0]}</Text> : null}
          </View>
          {p.values.map((v, j) => {
            const at = v === null ? null : barAt(c, v);
            return (
              <View key={j} style={styles.trackRow}>
                <View style={styles.track}>{at ? <View style={[styles.fill, { left: `${at.from * 100}%`, width: `${at.size * 100}%`, backgroundColor: INK[j] }]} /> : null}</View>
                {p.values.length > 1 ? <Text style={[styles.value, styles.beside]}>{p.said[j]}</Text> : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function Numbers({ c }: { c: Chart }) {
  const row = (label: string, cells: readonly string[], key: string | number, head = false) => (
    <View key={key} style={styles.tr} accessible accessibilityLabel={`${label} ${cells.join(", ")}`}>
      <Text style={[styles.note, { flex: 1.4 }]}>{label}</Text>
      {cells.map((v, j) => (
        <Text key={j} style={[head ? styles.note : styles.value, styles.td]}>
          {v}
        </Text>
      ))}
    </View>
  );
  return (
    <View>
      {c.series.length ? row("", c.series, "head", true) : null}
      {c.points.map((p, i) => row(p.label, p.said, i))}
    </View>
  );
}

const HEIGHT = 170;
const TOP = 8;
const FOOT = 22;
const RIGHT = 8;

function Line({ c }: { c: Chart }) {
  const [width, setWidth] = useState(0);
  const [on, setOn] = useState<number | null>(null);
  const { at: ticks, decimals } = useMemo(() => ticksOf(c), [c]);
  const names = ticks.map((t) => withUnit(c, t, decimals));
  const left = Math.max(...names.map((n) => n.length)) * 6.8 + 8;
  const last = c.points.length - 1;
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const x = (i: number) => left + (i / last) * Math.max(0, width - left - RIGHT);
  const y = (v: number) => TOP + (1 - (v - low) / (high - low)) * (HEIGHT - TOP - FOOT);
  const step = (to: number) => setOn(Math.max(0, Math.min(last, to)));
  const touch = (e: GestureResponderEvent) => step(Math.round(((e.nativeEvent.locationX - left) / Math.max(1, width - left - RIGHT)) * last));
  const point = c.points[on ?? last];
  const said = point.said.map((v, j) => (c.series[j] ? `${c.series[j]} ${v}` : v)).join(" · ");
  return (
    <View>
      {/* Its own line over the plot, always there, so nothing moves. */}
      <Text style={styles.readout}>
        <Text style={{ fontWeight: "700" }}>{point.label}</Text>
        {"  "}
        {said}
      </Text>
      <View
        style={{ height: HEIGHT }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        // A finger along it reads it; the thread still scrolls if it goes up or down.
        onStartShouldSetResponder={() => true}
        onResponderGrant={touch}
        onResponderMove={touch}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={sayChart(c)}
        accessibilityValue={{ text: `${point.label}, ${said}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => step((on ?? last) + (e.nativeEvent.actionName === "increment" ? 1 : -1))}
      >
        {width > 0 ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {ticks.map((t, i) => (
              <View key={t}>
                <View style={[styles.grid, { left, right: RIGHT, top: y(t) }]} />
                <Text allowFontScaling={false} style={[styles.tick, { left: 0, width: left - 6, top: y(t) - 8, textAlign: "right" }]}>
                  {names[i]}
                </Text>
              </View>
            ))}
            {on !== null ? <View style={[styles.cross, { left: x(on), top: TOP, height: HEIGHT - TOP - FOOT }]} /> : null}
            {c.points[0].values.map((_, j) => (
              <Series key={j} values={c.points.map((p) => p.values[j])} on={on ?? last} ink={INK[j]} x={x} y={y} />
            ))}
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.tick, { left, top: HEIGHT - 16, width: (width - left) / 2 }]}>
              {c.points[0].label}
            </Text>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.tick, { right: RIGHT, top: HEIGHT - 16, width: (width - left) / 2 - RIGHT, textAlign: "right" }]}>
              {c.points[last].label}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const THICK = 2;
const DOT = 8;

/** One series: a strip between each two neighbours, broken where a number is
 *  missing; a number with none either side is a dot. */
function Series({ values, on, ink, x, y }: { values: (number | null)[]; on: number; ink: string; x(i: number): number; y(v: number): number }) {
  return (
    <>
      {values.map((v, i) => {
        if (v === null) return null;
        const next = values[i + 1] ?? null;
        const alone = next === null && (values[i - 1] ?? null) === null;
        const dot = i === on || alone ? <View key={`d${i}`} style={[styles.dot, { backgroundColor: ink, left: x(i) - DOT / 2, top: y(v) - DOT / 2 }]} /> : null;
        if (next === null) return dot;
        const dx = x(i + 1) - x(i);
        const dy = y(next) - y(v);
        const long = Math.hypot(dx, dy) + THICK / 2;
        return [
          <View
            key={i}
            style={{
              position: "absolute",
              left: (x(i) + x(i + 1)) / 2 - long / 2,
              top: (y(v) + y(next)) / 2 - THICK / 2,
              width: long,
              height: THICK,
              borderRadius: THICK / 2,
              backgroundColor: ink,
              transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
            }}
          />,
          dot,
        ];
      })}
    </>
  );
}

const styles = StyleSheet.create({
  toggle: { color: C.muted, fontSize: T.small, fontWeight: "600" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  key: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  note: { color: C.muted, fontSize: T.note, lineHeight: LH.note },
  bars: { gap: 10 },
  bar: { gap: 4 },
  barHead: { flexDirection: "row", gap: 10 },
  barLabel: { flex: 1, color: C.text, fontSize: T.small, lineHeight: LH.small },
  value: { color: C.text, fontSize: T.small, lineHeight: LH.small, fontVariant: ["tabular-nums"] },
  trackRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  beside: { minWidth: 56, textAlign: "right" },
  track: { flex: 1, height: 8 },
  fill: { position: "absolute", top: 0, bottom: 0, minWidth: 2, borderRadius: 3 },
  tr: { flexDirection: "row", gap: 10, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  td: { flex: 1, textAlign: "right" },
  readout: { color: C.text, fontSize: T.small, lineHeight: LH.small, fontVariant: ["tabular-nums"], marginBottom: 6 },
  grid: { position: "absolute", height: StyleSheet.hairlineWidth, backgroundColor: C.line },
  cross: { position: "absolute", width: 1, backgroundColor: C.muted },
  tick: { position: "absolute", color: C.muted, fontSize: T.tiny, lineHeight: 16, fontVariant: ["tabular-nums"] },
  dot: { position: "absolute", width: DOT, height: DOT, borderRadius: DOT / 2 },
});
