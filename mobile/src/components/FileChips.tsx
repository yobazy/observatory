// The files a thread made or showed, as chips to open full screen (S81):
// under the reply that names them, and as the strip of its recent files at
// the top of the reader and under the previewer. A picture shows itself.
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { authHeaders, previewUrl } from "@/api/api";
import { useHost } from "@/nebula/store";
import { previewHref } from "@/nebula/routes";
import { baseName, kindOf, type Kind } from "@/nebula/previewFiles";
import { haptic } from "@/lib/haptics";
import { C, MONO, R, T } from "@/theme";

const BADGE: Record<Kind, string> = { html: "HTML", markdown: "MD", image: "IMG", video: "VIDEO", pdf: "PDF", csv: "CSV", text: "TXT" };

export function FileChips({
  hostId,
  paths,
  thread,
  current,
  onOpen,
  big,
}: {
  hostId: string;
  paths: string[];
  /** The thread they're from: comments go there, and its strip shows. */
  thread?: string;
  /** The one open now, in the previewer's strip. */
  current?: string;
  /** In the previewer: flip to it instead of opening another. */
  onOpen?(path: string): void;
  /** The strip's bigger chips, with a picture's thumbnail. */
  big?: boolean;
}) {
  const host = useHost(hostId);
  if (!paths.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
      {paths.map((p) => {
        const kind = kindOf(p);
        const on = p === current;
        return (
          <Pressable
            key={p}
            onPress={() => {
              haptic.tap();
              if (onOpen) onOpen(p);
              else router.push(previewHref(hostId, p, thread));
            }}
            style={({ pressed }) => [styles.chip, big && styles.big, on && styles.on, pressed && { opacity: 0.75 }]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`Preview ${baseName(p)}`}
          >
            {kind === "image" && host ? (
              <Image source={{ uri: previewUrl(host, p), headers: authHeaders(host) }} style={big ? styles.thumbBig : styles.thumb} resizeMode="cover" />
            ) : (
              <View style={[styles.badge, big && styles.badgeBig]}>
                <Text style={styles.badgeText}>{BADGE[kind]}</Text>
              </View>
            )}
            <Text style={[styles.name, on && { color: C.text }]} numberOfLines={1}>
              {baseName(p)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingVertical: 2 },
  chip: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 220, minHeight: 36, paddingLeft: 4, paddingRight: 12, borderRadius: R.pill, backgroundColor: C.raised },
  big: { minHeight: 52, borderRadius: R.row, paddingLeft: 6 },
  on: { borderWidth: 1, borderColor: C.accent },
  thumb: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.panel },
  thumbBig: { width: 40, height: 40, borderRadius: 8, backgroundColor: C.panel },
  badge: { minWidth: 28, height: 28, borderRadius: 14, paddingHorizontal: 5, backgroundColor: C.panel, alignItems: "center", justifyContent: "center" },
  badgeBig: { height: 40, minWidth: 40, borderRadius: 8 },
  badgeText: { color: C.accent, fontSize: T.tiny, fontWeight: "800", fontFamily: MONO },
  name: { color: C.muted, fontSize: T.small, flexShrink: 1 },
});
