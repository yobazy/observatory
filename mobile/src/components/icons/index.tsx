// The phone's icons, in one place (UI calm-down round 1). The build has no
// SVG, no icon font and no SF Symbols, so each is drawn with Views, or a
// plain Unicode mark iOS draws as text (never one it draws as an emoji).
// They don't grow with Dynamic Type: the words beside them do. Each one
// that stands for words keeps those words for VoiceOver where it's used.
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AgentStatus } from "@shared/nebula/types";
import type { Why } from "@shared/nebula/taskStates";
import { StatusDot } from "../StatusDot";
import { C } from "@/theme";

export type GlyphId = "machine" | "notify" | "moon" | "bubble" | "list" | "stack" | "meter" | "clock" | "info" | "update" | "chart" | "star" | "plus" | "compress" | "phone" | "keys" | "search" | "folder" | "file" | "bug" | "up" | "down" | "right" | "more" | "check" | "close" | "copy" | "gear" | "filter";

/** A glyph `size` points square, drawn in `color`; `bg` is what it sits on
 *  (the moon's shadow is cut from it). */
export function Glyph({ id, color, size = 16, bg = C.panel }: { id: GlyphId; color: string; size?: number; bg?: string }) {
  const s = size;
  const w = Math.max(1.5, s / 10);
  const box = { width: s, height: s, alignItems: "center" as const, justifyContent: "center" as const };
  const mark = (t: string, scale = 0.9, weight: "700" | "800" = "800") => (
    <View style={box}>
      <Text allowFontScaling={false} style={{ color, fontSize: s * scale, lineHeight: s * 1.05, fontWeight: weight, textAlign: "center" }}>
        {t}
      </Text>
    </View>
  );
  switch (id) {
    case "machine":
      // A screen on its stand.
      return (
        <View style={box}>
          <View style={{ width: s * 0.94, height: s * 0.64, borderRadius: s * 0.12, borderWidth: w, borderColor: color, marginTop: -s * 0.12 }} />
          <View style={{ position: "absolute", bottom: s * 0.06, width: s * 0.44, height: w, borderRadius: w, backgroundColor: color }} />
        </View>
      );
    case "notify":
      // iOS's own notifications mark: a card with a dot at its corner.
      return (
        <View style={box}>
          <View style={{ width: s * 0.78, height: s * 0.78, borderRadius: s * 0.22, borderWidth: w, borderColor: color, marginTop: s * 0.1, marginRight: s * 0.1 }} />
          <View style={{ position: "absolute", top: 0, right: 0, width: s * 0.38, height: s * 0.38, borderRadius: s, backgroundColor: color, borderWidth: w * 0.8, borderColor: bg }} />
        </View>
      );
    case "moon":
      return (
        <View style={box}>
          <View style={{ width: s * 0.8, height: s * 0.8, borderRadius: s, backgroundColor: color }} />
          <View style={{ position: "absolute", top: s * 0.02, right: s * 0.02, width: s * 0.62, height: s * 0.62, borderRadius: s, backgroundColor: bg }} />
        </View>
      );
    case "bug":
      // A beetle: its head, then its shell parted down the middle.
      return (
        <View style={box}>
          <View style={{ position: "absolute", top: s * 0.04, width: s * 0.36, height: s * 0.3, borderRadius: s, backgroundColor: color }} />
          <View style={{ width: s * 0.7, height: s * 0.74, marginTop: s * 0.22, borderRadius: s, backgroundColor: color, borderWidth: w * 0.6, borderColor: bg }} />
          <View style={{ position: "absolute", top: s * 0.34, bottom: s * 0.08, width: w * 0.8, backgroundColor: bg }} />
        </View>
      );
    case "copy":
      // One sheet over another.
      return (
        <View style={box}>
          <View style={{ position: "absolute", top: 0, left: 0, width: s * 0.7, height: s * 0.7, borderRadius: s * 0.18, borderWidth: w, borderColor: color }} />
          <View style={{ position: "absolute", bottom: 0, right: 0, width: s * 0.7, height: s * 0.7, borderRadius: s * 0.18, borderWidth: w, borderColor: color, backgroundColor: bg }} />
        </View>
      );
    case "gear":
      // Its teeth four bars across a ring.
      return (
        <View style={box}>
          {[0, 45, 90, 135].map((deg) => (
            <View key={deg} style={{ position: "absolute", width: s * 0.17, height: s * 0.95, borderRadius: s * 0.06, backgroundColor: color, transform: [{ rotate: `${deg}deg` }] }} />
          ))}
          <View style={{ width: s * 0.7, height: s * 0.7, borderRadius: s, borderWidth: s * 0.17, borderColor: color, backgroundColor: bg }} />
        </View>
      );
    case "filter":
      return (
        <View style={[box, { gap: s * 0.16 }]}>
          {[0.9, 0.6, 0.3].map((of) => (
            <View key={of} style={{ width: s * of, height: w, borderRadius: w, backgroundColor: color }} />
          ))}
        </View>
      );
    case "folder":
      // Its tab, then its body.
      return (
        <View style={box}>
          <View style={{ position: "absolute", top: s * 0.12, left: s * 0.04, width: s * 0.42, height: s * 0.3, borderTopLeftRadius: s * 0.1, borderTopRightRadius: s * 0.1, backgroundColor: color }} />
          <View style={{ width: s * 0.94, height: s * 0.64, marginTop: s * 0.14, borderRadius: s * 0.12, borderWidth: w, borderColor: color, backgroundColor: bg }} />
        </View>
      );
    case "file":
      // A page, two lines on it.
      return (
        <View style={box}>
          <View style={{ width: s * 0.66, height: s * 0.86, borderRadius: s * 0.12, borderWidth: w, borderColor: color, alignItems: "center", justifyContent: "center", gap: s * 0.1 }}>
            <View style={{ width: s * 0.3, height: w * 0.8, borderRadius: w, backgroundColor: color }} />
            <View style={{ width: s * 0.3, height: w * 0.8, borderRadius: w, backgroundColor: color }} />
          </View>
        </View>
      );
    case "bubble":
      return (
        <View style={box}>
          <View style={{ width: s * 0.9, height: s * 0.74, borderRadius: s * 0.32, borderBottomLeftRadius: s * 0.06, backgroundColor: color }} />
        </View>
      );
    case "list":
      return (
        <View style={[box, { gap: s * 0.13 }]}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: s * 0.12 }}>
              <View style={{ width: s * 0.16, height: s * 0.16, borderRadius: s, backgroundColor: color }} />
              <View style={{ width: s * 0.6, height: w, borderRadius: w, backgroundColor: color }} />
            </View>
          ))}
        </View>
      );
    case "stack":
      return (
        <View style={box}>
          <View style={{ position: "absolute", top: s * 0.08, right: s * 0.06, width: s * 0.62, height: s * 0.62, borderRadius: s * 0.16, borderWidth: w, borderColor: color }} />
          <View style={{ position: "absolute", bottom: s * 0.08, left: s * 0.06, width: s * 0.62, height: s * 0.62, borderRadius: s * 0.16, backgroundColor: color }} />
        </View>
      );
    case "meter":
      return (
        <View style={[box, { flexDirection: "row", alignItems: "flex-end", gap: s * 0.1, paddingBottom: s * 0.1 }]}>
          {[0.35, 0.6, 0.85].map((h) => (
            <View key={h} style={{ width: s * 0.2, height: s * h, borderRadius: s * 0.06, backgroundColor: color }} />
          ))}
        </View>
      );
    case "chart":
      return (
        <View style={[box, { alignItems: "flex-start", gap: s * 0.12, paddingLeft: s * 0.08 }]}>
          {[0.8, 0.5, 0.65].map((l, i) => (
            <View key={i} style={{ width: s * l, height: s * 0.16, borderRadius: s * 0.06, backgroundColor: color }} />
          ))}
        </View>
      );
    case "clock":
      return (
        <View style={box}>
          <View style={{ width: s * 0.86, height: s * 0.86, borderRadius: s, borderWidth: w, borderColor: color }} />
          <View style={{ position: "absolute", top: s * 0.22, left: s / 2 - w / 2, width: w, height: s * 0.3, borderRadius: w, backgroundColor: color }} />
          <View style={{ position: "absolute", top: s / 2 - w / 2, left: s / 2 - w / 2, width: s * 0.24, height: w, borderRadius: w, backgroundColor: color }} />
        </View>
      );
    case "plus":
      return (
        <View style={box}>
          <View style={{ position: "absolute", width: s * 0.7, height: w * 1.3, borderRadius: w, backgroundColor: color }} />
          <View style={{ position: "absolute", width: w * 1.3, height: s * 0.7, borderRadius: w, backgroundColor: color }} />
        </View>
      );
    case "compress":
      // Two bars pressed together: compaction.
      return (
        <View style={[box, { gap: s * 0.12 }]}>
          <View style={{ width: s * 0.26, height: s * 0.26, marginTop: -s * 0.12, borderBottomWidth: w * 1.2, borderRightWidth: w * 1.2, borderColor: color, transform: [{ rotate: "45deg" }] }} />
          <View style={{ width: s * 0.8, height: w * 1.2, borderRadius: w, backgroundColor: color }} />
          <View style={{ width: s * 0.8, height: w * 1.2, borderRadius: w, backgroundColor: color }} />
        </View>
      );
    case "keys":
      // A keyboard: two rows of keys and its space bar.
      return (
        <View style={box}>
          <View style={{ width: s, height: s * 0.68, borderRadius: s * 0.14, borderWidth: w, borderColor: color, alignItems: "center", justifyContent: "space-evenly" }}>
            {[0, 1].map((r) => (
              <View key={r} style={{ flexDirection: "row", gap: s * 0.1 }}>
                {[0, 1, 2, 3].map((k) => (
                  <View key={k} style={{ width: s * 0.09, height: s * 0.09, backgroundColor: color }} />
                ))}
              </View>
            ))}
            <View style={{ width: s * 0.42, height: s * 0.09, backgroundColor: color }} />
          </View>
        </View>
      );
    case "phone":
      // A phone: tall, rounded, its speaker slot.
      return (
        <View style={box}>
          <View style={{ width: s * 0.56, height: s * 0.92, borderRadius: s * 0.14, borderWidth: w, borderColor: color, alignItems: "center", paddingTop: s * 0.1 }}>
            <View style={{ width: s * 0.18, height: w, borderRadius: w, backgroundColor: color }} />
          </View>
        </View>
      );
    case "search":
      // A magnifier: a ring and its handle down to the right.
      return (
        <View style={box}>
          <View style={{ position: "absolute", left: s * 0.1, top: s * 0.1, width: s * 0.62, height: s * 0.62, borderRadius: s, borderWidth: w * 1.2, borderColor: color }} />
          <View
            style={{ position: "absolute", left: s * 0.6, top: s * 0.7, width: s * 0.34, height: w * 1.4, borderRadius: w, backgroundColor: color, transform: [{ rotate: "45deg" }] }}
          />
        </View>
      );
    case "up":
      // An arrow: a stem and two strokes meeting at its head.
      return (
        <View style={box}>
          <View style={{ position: "absolute", top: s * 0.14, width: w * 1.3, height: s * 0.76, borderRadius: w, backgroundColor: color }} />
          <View style={{ position: "absolute", top: s * 0.2, width: s * 0.46, height: s * 0.46, borderTopWidth: w * 1.3, borderLeftWidth: w * 1.3, borderColor: color, borderTopLeftRadius: w * 0.6, transform: [{ rotate: "45deg" }] }} />
        </View>
      );
    case "down":
      return (
        <View style={[box, { transform: [{ rotate: "180deg" }] }]}>
          <Glyph id="up" color={color} size={s} />
        </View>
      );
    case "right":
      // A chevron, its point a third in from the right.
      return (
        <View style={box}>
          <View style={{ width: s * 0.56, height: s * 0.56, marginLeft: -s * 0.28, borderTopWidth: w * 1.2, borderRightWidth: w * 1.2, borderColor: color, borderTopRightRadius: w * 0.5, transform: [{ rotate: "45deg" }] }} />
        </View>
      );
    case "more":
      return (
        <View style={[box, { flexDirection: "row", gap: s * 0.14 }]}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ width: s * 0.2, height: s * 0.2, borderRadius: s, backgroundColor: color }} />
          ))}
        </View>
      );
    case "check":
      return (
        <View style={box}>
          <View style={{ width: s * 0.42, height: s * 0.74, marginTop: -s * 0.16, borderBottomWidth: w * 1.4, borderRightWidth: w * 1.4, borderColor: color, borderBottomRightRadius: w * 0.5, transform: [{ rotate: "42deg" }] }} />
        </View>
      );
    case "close":
      return (
        <View style={box}>
          {["45deg", "-45deg"].map((r) => (
            <View key={r} style={{ position: "absolute", width: s * 0.86, height: w * 1.3, borderRadius: w, backgroundColor: color, transform: [{ rotate: r }] }} />
          ))}
        </View>
      );
    case "info":
      return mark("i", 0.85, "800");
    case "update":
      return mark("↓", 0.95);
    case "star":
      return mark("★", 0.85, "700");
  }
}

/** A setting's icon as iOS Settings draws them: a white glyph on a small
 *  rounded square of its own colour. */
export function IconTile({ id, tint, ink = "#ffffff", size = 29 }: { id: GlyphId; tint: string; /** The glyph's colour: dark on a pale tint. */ ink?: string; size?: number }) {
  return (
    <View
      style={[styles.tile, { width: size, height: size, borderRadius: Math.round(size * 0.24), backgroundColor: tint }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Glyph id={id} color={ink} size={Math.round(size * 0.6)} bg={tint} />
    </View>
  );
}

/** The tiles' colours: iOS Settings' own, a shade softer on the night blue. */
export const TINT = {
  blue: "#3d7bf0",
  red: "#e0566a",
  indigo: "#6461d6",
  purple: "#9a5ad6",
  teal: "#2f9fb5",
  green: "#36a865",
  orange: "#e8873a",
  pink: "#d9558f",
  grey: "#6f7685",
};

/** Where a task stands, as one mark (the Tasks rows): a question to decide,
 *  a prompt in its terminal, finished and unread, working (it breathes), a
 *  usage limit, ended or cut off, done. Colour and shape say it; the row's
 *  VoiceOver label says it in words. */
export function TaskGlyph({ why, status, size = 16 }: { why: Why; status: AgentStatus; size?: number }) {
  const s = size;
  const disc = (bg: string, child: ReactNode, square = false) => (
    <View style={{ width: s, height: s, borderRadius: square ? s * 0.28 : s, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>{child}</View>
  );
  const ink = (t: string, scale = 0.72) => (
    <Text allowFontScaling={false} style={{ color: C.accentInk, fontSize: s * scale, lineHeight: s, fontWeight: "800", textAlign: "center" }}>
      {t}
    </Text>
  );
  const ring = (color: string) => <View style={{ width: s * 0.8, height: s * 0.8, borderRadius: s, borderWidth: 1.6, borderColor: color }} />;
  const wrap = (child: ReactNode) => <View style={{ width: s + 2, height: s + 2, alignItems: "center", justifyContent: "center" }}>{child}</View>;
  switch (why) {
    case "decide":
      return wrap(disc(C.waiting, ink("?")));
    case "prompt":
      return wrap(disc(C.waiting, <Glyph id="right" color={C.accentInk} size={s * 0.6} />, true));
    case "unread":
      // New, as a mail app's unread dot: not the ✓ of done.
      return wrap(<View style={{ width: s * 0.6, height: s * 0.6, borderRadius: s, backgroundColor: C.accent }} />);
    case "working":
    case "starting":
      return wrap(<StatusDot status={status === "running" ? "running" : "fresh"} size={s * 0.55} />);
    case "limit":
      // Waiting for the limit to reset: a clock.
      return wrap(<Glyph id="clock" color={C.amber} size={s} bg={C.panel} />);
    case "cut off":
      return wrap(ring(C.amber));
    case "ended":
    case "archived":
      return wrap(ring(C.idle));
    case "done":
      return wrap(<Glyph id="check" color={C.done} size={s * 0.85} />);
  }
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center" },
});
