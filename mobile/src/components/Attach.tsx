// Photos and videos in a reply, as the Mac app's Read view shows them
// (ReaderAttach.tsx): + by the box picks them (the library, several at once,
// or the camera), and each shows over the box as a thumbnail while it goes
// up to the thread's machine, with how far it's got; once it's there its
// path is in the reply. × takes one out. A sent message shows its pictures
// under its bubble. A tap opens one full screen.
import { useContext, useRef, useState } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { authHeaders, previewUrl } from "@/api/api";
import { attach, localCopy, remove, retryAttachments, setUploader, useAttachments, type Attachment } from "@/nebula/attachments";
import { upload } from "@/nebula/uploader";
import { draftKey, setDraft, draftOf } from "@/nebula/drafts";
import { errText } from "@/nebula/client";
import { previewHref } from "@/nebula/routes";
import { getApp, hostOf, online, useApp } from "@/nebula/store";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { mediaIn, percent, sentWords, type MediaKind } from "@/lib/media";
import { pickMedia } from "@/lib/pick";
import { withoutToken } from "@shared/nebula/drafts";
import { Sheet } from "./Sheet";
import { MediaHost } from "./mediaHost";
import { C, R, T } from "@/theme";
import { Glyph } from "@/components/icons";

const THUMB = 64;

setUploader(upload);

export { MediaHost };

/** Put picked files in the reply, saying what happened. */
export function addPicked(hostId: string, agentId: string, files: { uri: string; name: string; kind: MediaKind; size: number | null }[]) {
  if (!files.length) return;
  attach(hostId, agentId, files);
  haptic.tap();
  if (!online(getApp(), hostId)) toast(`${files.length === 1 ? "It goes" : "They go"} up once ${hostOf(getApp(), hostId)?.name ?? "its machine"} is back`);
}

/** + by the reply box: the photo library or the camera. */
export function AttachButton({ hostId, agentId, size = 40, title = "Attach to your reply", disabled }: { hostId: string; agentId: string; size?: number; title?: string; disabled?: boolean }) {
  const [menu, setMenu] = useState(false);
  /** Picked in the sheet, for once it's gone. */
  const next = useRef<"library" | "camera" | null>(null);
  const pick = async (from: "library" | "camera") => {
    try {
      const files = await pickMedia(from);
      if (files) addPicked(hostId, agentId, files);
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    }
  };
  return (
    <>
      <Pressable
        disabled={disabled}
        onPress={() => {
          haptic.tap();
          // The web's file picker has the camera in it already.
          if (Platform.OS === "web") void pick("library");
          else setMenu(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Attach photos or videos"
        hitSlop={4}
        style={({ pressed }) => [styles.plus, { width: size, height: size }, pressed && { backgroundColor: C.press }]}
      >
        <View style={styles.plusH} />
        <View style={styles.plusV} />
      </Pressable>
      <Sheet
        open={menu}
        title={title}
        groups={[
          [
            { label: "Photo library", note: "Photos and videos, several at once", onPress: () => void (next.current = "library") },
            { label: "Take a photo or video", onPress: () => void (next.current = "camera") },
          ],
        ]}
        onClose={() => setMenu(false)}
        onGone={() => {
          const from = next.current;
          next.current = null;
          // A frame for iOS to take the sheet's own window away.
          if (from) setTimeout(() => void pick(from), 50);
        }}
      />
    </>
  );
}

/** Where a file on the machine shows from: the phone's own copy when it went up from here. */
function sourceOf(hostId: string, path: string) {
  const mine = localCopy(path);
  if (mine) return { uri: mine };
  const host = hostOf(getApp(), hostId);
  return host ? { uri: previewUrl(host, path), headers: authHeaders(host) } : null;
}

function baseName(path: string) {
  return path.split("/").pop() ?? path;
}

/** A picture's thumbnail, or a video's tile (a ▶: React Native draws no video frame). */
function Face({ kind, source, name }: { kind: MediaKind; source: { uri: string; headers?: Record<string, string> } | null; name: string }) {
  if (kind === "video" || !source)
    return (
      <View style={[styles.face, styles.video]}>
        <Text style={styles.play}>{kind === "video" ? "▶" : "?"}</Text>
        <Text style={styles.tileName} numberOfLines={1}>
          {name}
        </Text>
      </View>
    );
  return <Image source={source} style={styles.face} resizeMode="cover" accessibilityIgnoresInvertColors />;
}

/** One on its way up: its progress over it, waiting for its machine, or failed (tap to try again). */
function Going({ a, machine, removable }: { a: Attachment; machine: string; removable: boolean }) {
  const label =
    a.state === "failed" ? "Failed · tap to retry" : a.state === "waiting" ? `Waiting for ${machine}` : a.state === "done" ? "Up" : `Uploading ${sentWords(a.sent, a.total) || percent(a.sent, a.total)}`;
  return (
    <View style={styles.cell}>
      <Pressable
        onPress={() => {
          if (a.state !== "failed") return;
          haptic.press();
          retryAttachments([a.id]);
        }}
        accessibilityRole={a.state === "failed" ? "button" : "image"}
        accessibilityLabel={`${a.name}: ${a.state === "failed" ? `didn't go up, ${a.error ?? ""}. Tap to try again.` : label}`}
      >
        {/* A video's own tile says ▶ and its name where the size goes. */}
        {a.kind === "video" ? <View style={styles.face} /> : <Face kind={a.kind} source={{ uri: a.uri }} name={a.name} />}
        <View style={[styles.veil, a.state === "failed" && styles.veilFailed]}>
          <Text style={[styles.veilText, a.state === "uploading" && a.total > 0 && styles.veilSize]} numberOfLines={2}>
            {a.state === "failed" ? "!" : a.state === "waiting" ? "…" : a.state === "done" ? "Up" : sentWords(a.sent, a.total) || percent(a.sent, a.total)}
          </Text>
        </View>
        {a.state === "uploading" ? (
          <View style={styles.track}>
            <View style={[styles.bar, { width: `${a.total > 0 ? Math.min(100, (a.sent / a.total) * 100) : 0}%` }]} />
          </View>
        ) : null}
      </Pressable>
      {removable ? <Remove name={a.name} onPress={() => remove(a.id)} /> : null}
    </View>
  );
}

function Remove({ name, onPress }: { name: string; onPress(): void }) {
  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      hitSlop={8}
      style={({ pressed }) => [styles.x, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={`Take ${name} out of the reply`}
    >
      <Glyph id="close" color={C.text} size={10} />
    </Pressable>
  );
}

/** Over the reply box, or under New task's words (`flush`: in line with them): what's going up for it, then the pictures and videos its text names. */
export function Attached({ hostId, agentId, draft, flush, locked }: { hostId: string; agentId: string; draft: string; flush?: boolean; locked?: boolean }) {
  const key = draftKey(hostId, agentId);
  const all = useAttachments();
  const going = all.filter((a) => a.hostId === hostId && a.agentId === agentId && a.owner === null);
  const machine = useApp((s) => hostOf(s, hostId)?.name ?? "its machine");
  const named = mediaIn(draft);
  if (!going.length && !named.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, flush && { paddingHorizontal: 0, paddingTop: 2 }]} style={styles.strip} accessibilityLabel="Attached photos and videos">
      {named.map((m) => (
        <View key={m.path} style={styles.cell}>
          <Pressable onPress={() => router.push(previewHref(hostId, m.path, agentId))} accessibilityRole="imagebutton" accessibilityLabel={`Open ${baseName(m.path)}`}>
            <Face kind={m.kind} source={sourceOf(hostId, m.path)} name={baseName(m.path)} />
          </Pressable>
          <Remove name={baseName(m.path)} onPress={() => setDraft(key, withoutToken(draftOf(key), m.token))} />
        </View>
      ))}
      {going.map((a) => (
        <Going key={a.id} a={a} machine={machine} removable={!locked} />
      ))}
    </ScrollView>
  );
}

/** Under a sent message: the pictures and videos it names, and those it's still sending up. */
export function SentMedia({ text, attach = [] }: { text: string; attach?: readonly string[] }) {
  const at = useContext(MediaHost);
  const all = useAttachments();
  const machine = useApp((s) => (at ? (hostOf(s, at.hostId)?.name ?? "its machine") : ""));
  if (!at) return null;
  const named = mediaIn(text);
  const going = all.filter((a) => attach.includes(a.id));
  if (!named.length && !going.length) return null;
  return (
    <View style={styles.sent}>
      {named.map((m) => (
        <Pressable key={m.path} onPress={() => router.push(previewHref(at.hostId, m.path, at.thread))} accessibilityRole="imagebutton" accessibilityLabel={`Open ${baseName(m.path)}`}>
          <Face kind={m.kind} source={sourceOf(at.hostId, m.path)} name={baseName(m.path)} />
        </Pressable>
      ))}
      {going.map((a) => (
        <Going key={a.id} a={a} machine={machine} removable={false} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  plus: { borderRadius: R.pill, alignItems: "center", justifyContent: "center", backgroundColor: C.raised },
  plusH: { position: "absolute", width: 16, height: 2, borderRadius: 1, backgroundColor: C.text },
  plusV: { position: "absolute", width: 2, height: 16, borderRadius: 1, backgroundColor: C.text },
  strip: { flexGrow: 0 },
  row: { gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2 },
  cell: { width: THUMB, height: THUMB, marginTop: 6, marginRight: 6 },
  face: { width: THUMB, height: THUMB, borderRadius: 12, backgroundColor: C.panel, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  video: { alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 4 },
  play: { color: C.text, fontSize: T.chevron },
  tileName: { color: C.faint, fontSize: T.tiny, maxWidth: THUMB - 8 },
  veil: { ...StyleSheet.absoluteFill, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  veilFailed: { backgroundColor: "rgba(160,20,30,0.55)" },
  veilText: { color: "#fff", fontSize: T.note, fontWeight: "700", fontVariant: ["tabular-nums"], textAlign: "center" },
  veilSize: { fontSize: T.tiny, lineHeight: 14, paddingHorizontal: 6 },
  track: { position: "absolute", left: 6, right: 6, bottom: 6, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)", overflow: "hidden" },
  bar: { height: 3, backgroundColor: "#fff" },
  x: { position: "absolute", top: -7, right: -7, width: 22, height: 22, borderRadius: 11, backgroundColor: C.raised, borderWidth: StyleSheet.hairlineWidth, borderColor: C.muted, alignItems: "center", justifyContent: "center" },
  sent: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6, maxWidth: THUMB * 3 + 12 },
});
