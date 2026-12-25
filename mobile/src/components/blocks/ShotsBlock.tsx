// Pictures with captions, from the thread's own machine: a tap opens one
// full screen. One that isn't there says so by its path.
import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Shots } from "@shared/nebula/replyBlocks";
import { saidPlainly } from "@shared/nebula/blockText";
import { authHeaders, previewUrl } from "@/api/api";
import { baseName } from "@/nebula/previewFiles";
import { previewHref } from "@/nebula/routes";
import { useHost } from "@/nebula/store";
import { useNamedFiles } from "@/nebula/useThreadFiles";
import { haptic } from "@/lib/haptics";
import { C, LH, R, T } from "@/theme";
import { useBlockHome } from "./context";
import { Frame, Words } from "./Words";

export function ShotsBlock({ shots: s }: { shots: Shots }) {
  const { hostId, agentId } = useBlockHome();
  const host = useHost(hostId);
  const files = useNamedFiles(hostId, agentId, s.shots.map((x) => x.path));
  return (
    <Frame title={s.title} links label="Pictures">
      <View style={styles.grid}>
        {s.shots.map(({ path, caption }) => {
          const file = files[path];
          return (
            <View key={path} style={s.shots.length === 1 ? styles.whole : styles.half}>
              {file && host ? (
                <Picture uri={previewUrl(host, file)} headers={authHeaders(host)} label={saidPlainly(caption) || baseName(path)} onOpen={() => router.push(previewHref(hostId, file, agentId))} />
              ) : (
                // The same room either way, so nothing moves when it comes.
                <View style={[styles.pic, styles.missing]}>
                  <Text style={styles.missingText}>{file === null ? `Not found: ${path}` : ""}</Text>
                </View>
              )}
              {caption ? <Words text={caption} links style={styles.caption} /> : null}
            </View>
          );
        })}
      </View>
    </Frame>
  );
}

function Picture({ uri, headers, label, onOpen }: { uri: string; headers: Record<string, string>; label: string; onOpen(): void }) {
  const [bad, setBad] = useState(false);
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onOpen();
      }}
      style={({ pressed }) => [styles.pic, pressed && { opacity: 0.75 }]}
      accessibilityRole="imagebutton"
      accessibilityLabel={`Open ${label}`}
    >
      {bad ? <Text style={styles.missingText}>Couldn't show it. Tap to open.</Text> : <Image source={{ uri, headers }} style={styles.img} resizeMode="contain" onError={() => setBad(true)} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  whole: { width: "100%", gap: 5 },
  half: { flexGrow: 1, flexBasis: "45%", gap: 5 },
  pic: { height: 190, borderRadius: R.row, overflow: "hidden", backgroundColor: C.night, alignItems: "center", justifyContent: "center" },
  img: { width: "100%", height: "100%" },
  missing: { padding: 10 },
  missingText: { color: C.muted, fontSize: T.caption, textAlign: "center" },
  caption: { color: C.muted, fontSize: T.note, lineHeight: LH.note },
});
