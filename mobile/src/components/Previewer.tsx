// A file an agent made, full screen (S81), as the desktop's Preview shows
// it: a picture to zoom (Before / After when git has it otherwise), a
// Markdown doc, a page, a PDF or a video in a web view, a CSV, a text file.
// It reloads when the file changes on its machine. Comment pins what should
// change; Send hands every new comment to the thread that made the file as
// one prompt (commentText.ts), held until its turn ends if it's busy. A
// preview reached from a thread has that thread's recent files underneath.
import { useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, Stack } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spotText, type Target } from "@shared/nebula/commentText";
import { authHeaders, base, previewUrl } from "@/api/api";
import { conn, errText } from "@/nebula/client";
import { useHost, useLive } from "@/nebula/store";
import { previewHref } from "@/nebula/routes";
import { useTranscript } from "@/nebula/useTranscript";
import { openFor, useThreadFiles, type Opened } from "@/nebula/useThreadFiles";
import { baseName, commentKind, pageTarget, recipientFor } from "@/nebula/previewFiles";
import { addComment, removeComment, sendComments, useComments } from "@/nebula/previewComments";
import { toast } from "@/nebula/toast";
import { withHeard } from "@/lib/dictation";
import { haptic } from "@/lib/haptics";
import { Mic, useDictation } from "./Mic";
import { Segmented } from "./Segmented";
import { Empty } from "./Empty";
import { FileChips } from "./FileChips";
import { PageView } from "./PageView";
import { useHeaderOffset, useKeyboardUp } from "@/lib/keyboard";
import { CsvView, DocView, ImageView, TextView } from "./PreviewBody";
import { Skeleton } from "./Motion";
import { Reaching } from "./Reaching";
import { HeaderTools } from "./tools";
import { C, MONO, R, T, TAP } from "@/theme";

/** Bigger than this, a picture is left to the Mac. */
const MAX_PICTURE = 40 * 1024 * 1024;
const POLL_MS = 2_000;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon" };

/** What a comment is on, said short for its row. */
function onWhat(t: Target): string {
  if (t.at) return `Spot ${spotText(t.at)}`;
  return t.text ? `${t.tag} “${t.text}”` : `<${t.tag}>`;
}

export function Previewer({ hostId, path, thread, rev }: { hostId: string; path: string; thread?: string; rev?: string }) {
  const host = useHost(hostId);
  const { world, socket } = useLive(hostId);
  const up = socket === "up";
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardUp(true);
  const headerOffset = useHeaderOffset();
  const [info, setInfo] = useState<Opened | null>(null);
  const [tries, retry] = useState(0);
  const [error, setError] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [updated, setUpdated] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [side, setSide] = useState<"after" | "before">("after");
  const [commenting, setCommenting] = useState(false);
  const [pending, setPending] = useState<Target | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const dictation = useDictation(hostId);
  const file = info?.path ?? path;
  const comments = useComments(hostId, file);
  const to = recipientFor(file, world.agents, world.worktrees, thread);

  // The thread it came from: its files, to flip through.
  const from = thread ? world.agents[thread] : undefined;
  const transcript = useTranscript(hostId, from);
  const files = useThreadFiles(hostId, thread ?? "", transcript?.entries, from ? world.worktrees[from.worktree_id]?.path : undefined);
  const strip = files.all.includes(file) ? files.all : [file, ...files.all];

  // What it is, and the machine serves it from now on.
  useEffect(() => {
    if (!up) return;
    let live = true;
    setError("");
    conn(hostId)
      .invoke<Opened>("open_preview", { path })
      .then((got) => live && setInfo(got))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [hostId, path, up, tries]);

  const kind = info?.kind;
  useEffect(() => {
    if (!info || (kind !== "markdown" && kind !== "text" && kind !== "csv")) return setText(null);
    let live = true;
    conn(hostId)
      .invoke<string>("read_preview_text", { path: info.path })
      .then((t) => live && setText(t))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [hostId, info, kind, version]);

  // A changed picture: git's version to compare, unless it's the same.
  useEffect(() => {
    setBefore(null);
    setSide("after");
    if (!info || kind !== "image") return;
    let live = true;
    conn(hostId)
      .invoke<{ data: string; same: boolean }>("git_file_before", { path: info.path, rev: rev ?? null })
      .then((b) => {
        const ext = info.path.slice(info.path.lastIndexOf(".") + 1).toLowerCase();
        if (live && !b.same) setBefore(`data:${MIME[ext] ?? "image/png"};base64,${b.data}`);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hostId, info, kind, rev, version]);

  // Reload when the file changes on the machine.
  const stamp = useRef(0);
  useEffect(() => {
    if (!info || !up) return;
    stamp.current = info.modified;
    const timer = setInterval(async () => {
      if (AppState.currentState !== "active") return;
      const [m] = await conn(hostId)
        .invoke<number[]>("preview_modified", { paths: [info.path] })
        .catch(() => [0]);
      if (!m || m === stamp.current) return;
      stamp.current = m;
      setVersion((v) => v + 1);
      setUpdated(true);
      setTimeout(() => setUpdated(false), 2_000);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [hostId, info, up]);

  const pick = (t: Target) => {
    haptic.tap();
    setPending(t);
  };
  const pin = () => {
    if (!pending || !note.trim()) return;
    addComment(hostId, file, pending, note);
    haptic.ok();
    setPending(null);
    setNote("");
  };
  const send = async () => {
    if (!to || !info || !comments.length) return;
    setSending(true);
    haptic.press();
    try {
      const { how, n } = await sendComments(hostId, file, commentKind(info.kind), to);
      const many = n === 1 ? "comment" : "comments";
      // S84: on its way from the tap; the thread shows it, and a failure says so and puts the pins back.
      toast(how === "sent" ? `Sending ${n} ${many} to ${to.name}` : `${to.name} is busy: the ${n} ${many} go when its turn ends`, 3_500);
      setCommenting(false);
    } catch (e) {
      haptic.warn();
      toast(`Couldn't send: ${errText(e)}`, 4_000);
    } finally {
      setSending(false);
    }
  };

  const canComment = kind === "image" || kind === "html" || kind === "markdown" || kind === "text" || kind === "csv";
  const header = (
    <>
      <Stack.Screen options={{ title: baseName(file) }} />
      <HeaderTools
        tools={
          canComment
            ? [
                {
                  id: "comment",
                  symbol: commenting ? "checkmark" : "text.bubble",
                  glyph: commenting ? "check" : "bubble",
                  label: commenting ? "Done commenting" : "Comment on it",
                  on: commenting,
                  onPress: () => {
                    setCommenting(!commenting);
                    setPending(null);
                    if (side === "before") setSide("after");
                  },
                },
              ]
            : []
        }
      />
    </>
  );

  if (!host) return <Empty title="Not paired" body="That machine isn't paired with this phone any more." />;
  if (error && !info)
    return (
      <>
        {header}
        <Empty title="Can't preview it" body={error} action="Try again" onAction={() => retry((n) => n + 1)} />
      </>
    );

  const bottom = insets.bottom + 24;
  const headers = authHeaders(host);
  const tooBig = kind === "image" && (info?.size ?? 0) > MAX_PICTURE;
  const body = !info ? (
    <Reaching hosts={[hostId]} rows={6} label={up ? "Opening the file" : "Connecting"} />
  ) : tooBig ? (
    <Empty title="Too big for the phone" body={`${baseName(file)} is ${Math.round(info.size / 1048576)} MB. Open it on the Mac.`} />
  ) : kind === "image" ? (
    <ImageView
      uri={side === "before" && before ? before : previewUrl(host, info.path, { rev: version })}
      headers={headers}
      comments={side === "before" ? [] : comments}
      commenting={commenting && side === "after"}
      onPick={pick}
    />
  ) : kind === "html" || kind === "pdf" || kind === "video" ? (
    <PageView
      key={`${version}:${commenting}`}
      uri={previewUrl(host, info.path, { rev: version, pick: commenting && kind === "html" })}
      headers={headers}
      base={base(host)}
      media={kind !== "html"}
      pins={kind === "html" ? comments.map((c, i) => ({ n: i + 1, selector: c.target.selector })) : []}
      onPick={(raw) => {
        const t = pageTarget(raw);
        if (t) pick(t);
      }}
    />
  ) : text === null ? (
    error ? <Text style={styles.none}>{error}</Text> : <Skeleton rows={6} label="Reading the file" />
  ) : kind === "markdown" ? (
    <DocView text={text} comments={comments} commenting={commenting} onPick={pick} bottom={bottom} />
  ) : kind === "csv" ? (
    <CsvView text={text} tab={/\.tsv$/i.test(file)} comments={comments} commenting={commenting} onPick={pick} bottom={bottom} />
  ) : (
    <TextView text={text} path={file} comments={comments} commenting={commenting} onPick={pick} bottom={bottom} />
  );

  // Nothing to do at the foot: the file has all of the screen.
  const foot = pending || commenting || comments.length > 0 || (thread && strip.length > 1);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.term }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={headerOffset}>
      {header}
      {before && !commenting ? (
        <View style={styles.seg}>
          <Segmented<"after" | "before">
            value={side}
            onChange={setSide}
            options={[
              { id: "before", label: rev ? `Before (${rev.slice(0, 10)})` : "Before (last commit)" },
              { id: "after", label: "After (now)" },
            ]}
          />
        </View>
      ) : null}
      {updated ? (
        <Text style={styles.updated} accessibilityLiveRegion="polite">
          Updated
        </Text>
      ) : null}
      <View style={{ flex: 1 }}>{body}</View>
      {foot ? (
      <View style={[styles.foot, { paddingBottom: (keyboard ? 0 : insets.bottom) + 8 }]}>
        {pending ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.on} numberOfLines={2}>
              {onWhat(pending)}
            </Text>
            <View style={styles.noteRow}>
              <TextInput
                selectionColor={C.accent}
                value={note}
                onChangeText={setNote}
                placeholder="What should change?"
                placeholderTextColor={C.faint}
                autoFocus
                multiline
                style={styles.input}
                accessibilityLabel="What should change"
              />
              {dictation && <Mic hostId={hostId} onText={(h) => setNote((t) => withHeard(t, h))} />}
            </View>
            <View style={styles.btns}>
              <Pressable onPress={() => setPending(null)} style={({ pressed }) => [styles.ghost, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                <Text style={styles.ghostText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={pin} disabled={!note.trim()} style={({ pressed }) => [styles.primary, !note.trim() ? { opacity: 0.4 } : pressed && { opacity: 0.6 }]} accessibilityRole="button">
                <Text style={styles.primaryText}>Pin it</Text>
              </Pressable>
            </View>
          </View>
        ) : commenting || comments.length ? (
          <View style={{ gap: 8 }}>
            {commenting ? (
              <Text style={styles.hint}>
                {kind === "image" ? "Tap the spot that should change." : kind === "html" ? "Tap what should change." : kind === "csv" ? "Tap a row." : "Tap a paragraph or a line."}
              </Text>
            ) : null}
            {comments.length ? (
              <ScrollView style={{ maxHeight: 132 }} contentContainerStyle={{ gap: 6 }}>
                {comments.map((c, i) => (
                  <View key={c.id} style={styles.comment}>
                    <Text style={styles.num}>{i + 1}</Text>
                    <Text style={styles.commentText} numberOfLines={2}>
                      <Text style={{ color: C.faint }}>{onWhat(c.target)}: </Text>
                      {c.note}
                    </Text>
                    <Pressable onPress={() => removeComment(hostId, file, c.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove comment ${i + 1}`}>
                      <Text style={styles.remove}>×</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : null}
            {comments.length ? (
              <Pressable
                onPress={() => void send()}
                disabled={!to || sending}
                style={[styles.primary, styles.sendBtn, (!to || sending) && { opacity: 0.4 }]}
                accessibilityRole="button"
                accessibilityLabel={`Send ${comments.length} ${comments.length === 1 ? "comment" : "comments"}`}
              >
                <Text style={styles.primaryText}>
                  Send {comments.length} {comments.length === 1 ? "comment" : "comments"}
                  {to ? ` to ${to.name}` : ""}
                </Text>
              </Pressable>
            ) : null}
            {comments.length && !to ? <Text style={styles.hint}>No live thread works in this file's checkout to send them to.</Text> : null}
          </View>
        ) : null}
        {thread && strip.length > 1 && !pending ? (
          <FileChips
            hostId={hostId}
            paths={strip}
            thread={thread}
            current={file}
            big
            onOpen={(p) => {
              if (p === file) return;
              void openFor(hostId, p);
              router.replace(previewHref(hostId, p, thread));
            }}
          />
        ) : null}
      </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  none: { color: C.faint, fontSize: T.small, padding: 16, textAlign: "center" },
  seg: { paddingHorizontal: 16, paddingVertical: 8 },
  updated: { position: "absolute", top: 8, alignSelf: "center", zIndex: 2, color: C.accentInk, backgroundColor: C.done, borderRadius: R.pill, overflow: "hidden", paddingHorizontal: 12, paddingVertical: 4, fontWeight: "700" },
  foot: { gap: 10, paddingHorizontal: 12, paddingTop: 10, backgroundColor: C.night, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  hint: { color: C.muted, fontSize: T.small },
  on: { color: C.faint, fontSize: T.note, fontFamily: MONO },
  noteRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, color: C.text, fontSize: T.body, backgroundColor: C.panel, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, paddingHorizontal: 12, paddingVertical: 9, minHeight: 40, maxHeight: 120 },
  btns: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
  ghost: { minHeight: TAP, paddingHorizontal: 16, borderRadius: R.pill, backgroundColor: C.raised, justifyContent: "center" },
  ghostText: { color: C.text, fontSize: T.label, fontWeight: "600" },
  primary: { minHeight: TAP, paddingHorizontal: 18, borderRadius: R.pill, backgroundColor: C.accent, justifyContent: "center", alignItems: "center" },
  sendBtn: { minHeight: TAP },
  primaryText: { color: C.accentInk, fontSize: T.label, fontWeight: "800" },
  comment: { flexDirection: "row", alignItems: "center", gap: 8 },
  num: { minWidth: 22, height: 22, borderRadius: 11, overflow: "hidden", backgroundColor: C.accent, color: C.accentInk, fontSize: T.caption, fontWeight: "800", textAlign: "center", lineHeight: 22 },
  commentText: { flex: 1, color: C.text, fontSize: T.small },
  remove: { color: C.faint, fontSize: T.label, paddingHorizontal: 4 },
});
