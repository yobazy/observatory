// Settings › Appearance: the desktop's themes (src/nebula/palettes.ts), each
// drawn as a small window in its own colors, and System / Dark / Black /
// Light. Screens build their styles once, at launch (theme.ts), so picking
// one keeps it and restarts the app into it.
import { DevSettings, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as Updates from "expo-updates";
import { LOOKS, paletteOf, type Look } from "@shared/nebula/palettes";
import { APPEARANCE, APPEARANCES, APPEARANCE_KEY, C, LH, LOOK, LOOK_KEY, R, SHADE, T, TAP, isLight } from "@/theme";
import { lookStore } from "@/lib/lookStore";
import { haptic } from "@/lib/haptics";
import { flushMetrics, track } from "@/metrics/track";
import { keepNow } from "@/nebula/keep";
import { toast } from "@/nebula/toast";
import { RowLine, Segments } from "./SettingRows";
import { Glyph } from "@/components/icons";

/** Keep the choice and start the app again in it. */
async function restartInto(key: string, value: string) {
  lookStore.set(key, value);
  track("action", "theme.change");
  await Promise.all([flushMetrics().catch(() => {}), keepNow()]);
  if (Platform.OS === "web") return void globalThis.location?.reload();
  try {
    await Updates.reloadAsync();
  } catch {
    // A debug build reloads its bundle; anything else on its next start.
    if (__DEV__) DevSettings.reload();
    else toast("Saved. It shows next time the app starts.");
  }
}

export function ThemeSetting() {
  return (
    <>
      <View style={styles.block}>
        <Segments choices={APPEARANCES} current={APPEARANCE} label="Appearance" onPick={(id) => void restartInto(APPEARANCE_KEY, id)} />
        <Text style={styles.hint}>System is dark for now, whatever iOS is set to: following it needs the next app build. Black is pure black, for OLED screens. The app restarts to change it.</Text>
      </View>
      {LOOKS.map((l) => (
        <View key={l.id}>
          <RowLine />
          <LookRow look={l} />
        </View>
      ))}
    </>
  );
}

function LookRow({ look }: { look: Look }) {
  const on = look.id === LOOK;
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        if (!on) void restartInto(LOOK_KEY, look.id);
      }}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${look.label}, ${look.note}`}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.press }]}
    >
      <Preview look={look} />
      <View style={styles.text}>
        <Text style={styles.label}>{look.label}</Text>
        <Text style={styles.note}>{look.note}</Text>
      </View>
      {on ? <Glyph id="check" color={C.accent} size={16} /> : null}
    </Pressable>
  );
}

/** The theme as a tiny window, in the shade the app is in now: its sidebar,
 *  a raised row with words on it, and its accent. */
function Preview({ look }: { look: Look }) {
  const p = paletteOf(look.id, SHADE);
  return (
    <View style={[styles.window, { backgroundColor: p.night, borderColor: isLight ? p.line : p.raised }]} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.side, { backgroundColor: p.panel }]} />
      <View style={styles.body}>
        <View style={[styles.card, { backgroundColor: p.raised }]}>
          <View style={[styles.word, { backgroundColor: p.text, width: 14 }]} />
          <View style={[styles.word, { backgroundColor: p.muted, width: 9 }]} />
        </View>
        <View style={[styles.dot, { backgroundColor: p.accent }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  hint: { color: C.faint, fontSize: T.note, lineHeight: LH.note },
  row: { minHeight: TAP + 16, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, gap: 2 },
  label: { color: C.text, fontSize: T.title, lineHeight: LH.title },
  note: { color: C.muted, fontSize: T.small, lineHeight: LH.small },
  window: { width: 46, height: 32, borderRadius: R.row / 2, borderWidth: StyleSheet.hairlineWidth, flexDirection: "row", overflow: "hidden" },
  side: { width: 12 },
  body: { flex: 1, padding: 5, justifyContent: "space-between" },
  card: { borderRadius: 3, paddingHorizontal: 3, paddingVertical: 3, gap: 2 },
  word: { height: 2, borderRadius: 1 },
  dot: { width: 6, height: 6, borderRadius: 3, alignSelf: "flex-end" },
});
