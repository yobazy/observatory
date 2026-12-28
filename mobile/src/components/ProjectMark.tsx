// A project's icon on the phone (S75), as the desktop shows it
// (src/nebula/projectIcons.ts, shared): the icon picked for it on a machine
// it's on (an emoji, or an image), else the repo's own logo, else its letter
// in its colour. A project on two machines takes a pick from either.
// iPhone can't draw an SVG without a native module, so those are passed
// over there (the web build draws them).
import { memo, useEffect } from "react";
import { Image, Platform, StyleSheet, Text, View } from "react-native";
import { groupIcon } from "@shared/nebula/projectIcons";
import { prefsAcross, useApp } from "@/nebula/store";
import { sameProps } from "@/lib/same";
import { askLogo, logoOf, useLogos } from "@/nebula/logos";

const canShow = (url: string) => Platform.OS === "web" || !url.startsWith("data:image/svg");

export interface MarkPlace {
  hostId: string;
  /** The project's folder on that machine. */
  path: string;
}

export const ProjectMark = memo(function ProjectMark({ name, places, size = 20 }: { name: string; places: MarkPlace[]; size?: number }) {
  const prefs = useApp(prefsAcross);
  useLogos();
  const want = useApp((s) => places.map((p) => `${p.hostId}\n${p.path}\n${s.live[p.hostId]?.socket === "up"}`).join("|"));
  useEffect(() => {
    for (const p of places) askLogo(p.hostId, p.path);
    // Asked again when a machine comes up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  const icon = groupIcon(
    name,
    places.map((p) => {
      const at = prefs[p.hostId];
      return { repo: p.path, picked: at?.projectIcons, colors: at?.projectColors, logo: logoOf(p.hostId, p.path) };
    }),
    canShow,
  );
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.24) };
  if (icon.kind === "image") return <Image source={{ uri: icon.value }} style={box} resizeMode="contain" accessibilityIgnoresInvertColors />;
  if (icon.kind === "emoji")
    return (
      <View style={[box, styles.center]}>
        <Text allowFontScaling={false} style={{ fontSize: Math.round(size * 0.8), lineHeight: Math.round(size * 1.05) }}>{icon.value}</Text>
      </View>
    );
  return (
    <View style={[box, styles.center, { backgroundColor: `hsl(${icon.hue}, 22%, 26%)` }]}>
      <Text allowFontScaling={false} style={{ color: `hsl(${icon.hue}, 35%, 80%)`, fontSize: Math.round(size * 0.58), fontWeight: "700" }}>{icon.value}</Text>
    </View>
  );
}, sameProps);

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
