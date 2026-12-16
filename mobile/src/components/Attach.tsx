// ＋ beside a reply box: a photo or video from this phone (its library or the
// camera) sent to the machine the thread runs on, and its path put in the
// reply (lib/attach.ts). What's attached shows over the box as thumbnails,
// × taking one out; sending clears them with the text that named them.
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { upload } from "@/api/api";
import { errText } from "@/nebula/client";
import { getApp, hostOf } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { carries, uploadName } from "@/lib/attach";
import { haptic } from "@/lib/haptics";
import { Sheet } from "./Sheet";
import { C, R } from "@/theme";

/** A file sent up: where it is on the machine, and how to show it here. */
export interface Attachment {
  path: string;
  uri: string;
  video: boolean;
}

const PICK: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images", "videos"],
  // JPEG and H.264 rather than HEIC and HEVC: what an agent can read.
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  quality: 0.85,
};

export function AttachButton({ hostId, onAttach, size = 40 }: { hostId: string; onAttach(a: Attachment): void; size?: number }) {
  const [menu, setMenu] = useState(false);
  const [sending, setSending] = useState(0);

  const send = async (assets: ImagePicker.ImagePickerAsset[]) => {
    const host = hostOf(getApp(), hostId);
    if (!host) return toast("Can't reach that machine now");
    setSending(assets.length);
    for (const a of assets) {
      try {
        const blob = await (await fetch(a.uri)).blob();
        const path = await upload(host, blob, uploadName(a));
        haptic.ok();
        onAttach({ path, uri: a.uri, video: a.type === "video" });
      } catch (e) {
        haptic.warn();
        toast(errText(e));
      }
      setSending((n) => n - 1);
    }
  };

  const pick = async (camera: boolean) => {
    setMenu(false);
    try {
      if (camera) {
        const p = await ImagePicker.requestCameraPermissionsAsync();
        if (!p.granted) {
          haptic.warn();
          return toast("The camera is off for Observatory in Settings.");
        }
      }
      const got = camera
        ? await ImagePicker.launchCameraAsync(PICK)
        : await ImagePicker.launchImageLibraryAsync({ ...PICK, allowsMultipleSelection: true, selectionLimit: 6 });
      if (!got.canceled && got.assets.length) await send(got.assets);
    } catch (e) {
      toast(errText(e));
    }
  };

  return (
    <>
      <Pressable
        onPress={() => (haptic.tap(), setMenu(true))}
        disabled={sending > 0}
        accessibilityRole="button"
        accessibilityLabel={sending ? "Sending the attachment" : "Attach a photo or video"}
        style={({ pressed }) => [styles.btn, { width: size, height: size }, pressed && { backgroundColor: C.press }]}
      >
        {sending > 0 ? (
          <ActivityIndicator color={C.muted} size="small" />
        ) : (
          <>
            <View style={styles.plusH} />
            <View style={styles.plusV} />
          </>
        )}
      </Pressable>
      <Sheet
        open={menu}
        onClose={() => setMenu(false)}
        groups={[
          [
            { label: "Photos and videos", detail: "Up to six at once", onPress: () => void pick(false) },
            { label: "Camera", onPress: () => void pick(true) },
          ],
        ]}
      />
    </>
  );
}

/** What the reply carries, over its box: a thumbnail each (a video's a
 *  dark tile with ▶), × taking it out. Only those the text still names. */
export function AttachedStrip({ items, text, onRemove }: { items: Attachment[]; text: string; onRemove(a: Attachment): void }) {
  const shown = items.filter((a) => carries(text, a.path));
  if (!shown.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip} accessibilityLabel="Attached photos and videos">
      {shown.map((a) => (
        <View key={a.path} style={styles.thumb}>
          {a.video ? (
            <View style={[styles.pic, styles.video]}>
              <Text style={styles.play}>▶</Text>
            </View>
          ) : (
            <Image source={{ uri: a.uri }} style={styles.pic} accessibilityIgnoresInvertColors />
          )}
          <Pressable onPress={() => onRemove(a)} hitSlop={8} style={styles.x} accessibilityRole="button" accessibilityLabel="Take it out of the reply">
            <Text style={styles.xText}>×</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  btn: { borderRadius: R.pill, alignItems: "center", justifyContent: "center", backgroundColor: C.raised },
  plusH: { position: "absolute", width: 14, height: 1.8, borderRadius: 1, backgroundColor: C.text },
  plusV: { position: "absolute", width: 1.8, height: 14, borderRadius: 1, backgroundColor: C.text },
  strip: { gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  thumb: { width: 56, height: 56 },
  pic: { width: 56, height: 56, borderRadius: 10, backgroundColor: C.panel },
  video: { alignItems: "center", justifyContent: "center", backgroundColor: C.raised },
  play: { color: C.text, fontSize: 18 },
  x: { position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: C.night, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center" },
  xText: { color: C.text, fontSize: 15, lineHeight: 17, fontWeight: "700" },
});
