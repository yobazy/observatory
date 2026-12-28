// A thread's terminal, or a terminal tab of its own (`kind=terminal`, from
// New task's Terminal only or a shell opened on a machine, shell.ts): xterm
// in a WebView, fed by the daemon's pty events for the session, with the key
// row under it. Attached while shown, sized to the phone; the Mac's own
// terminal sizes it back when it looks. A tab's ⋯ closes it.
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { keyBytes, readScale, scaledSize, stepScale, typedWithCtrl, type TermKeyId } from "@shared/web/termKeyBytes";
import { useTreeNames } from "@/nebula/copies";
import { useLive } from "@/nebula/store";
import { conn, errText } from "@/nebula/client";
import { useHostId } from "@/nebula/routes";
import { shellPlace } from "@/nebula/shell";
import { toast } from "@/nebula/toast";
import { haptic } from "@/lib/haptics";
import { noteSize } from "@/nebula/screen";
import { TerminalView, type TerminalHandle } from "@/terminal/TerminalView";
import type { FromPage } from "@/terminal/page";
import { TermKeys } from "@/components/TermKeys";
import { OfflineBar } from "@/components/OfflineBar";
import { useHeaderOffset, useKeyboardUp } from "@/lib/keyboard";
import { C, T } from "@/theme";
import { Mic, useDictation } from "@/components/Mic";
import { HeaderTools } from "@/components/tools";
import { ReadNotice } from "@/components/ReadNotice";
import { Reaching } from "@/components/Reaching";

const BASE_FONT = 12;
const SCALE_KEY = "observatory.termScale";

export default function Terminal() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const tab = kind === "terminal";
  // A tab is titled by where it is (its name is "phone" or the Mac's).
  const hostId = useHostId();
  const c = conn(hostId);
  const { world, socket } = useLive(hostId);
  const nameOf = useTreeNames();
  const name = tab ? (shellPlace(world, world.terminals[id], (wt) => nameOf(hostId, wt)) ?? world.terminals[id]?.name) : world.agents[id]?.name;
  const up = socket === "up" && world.loaded && world.link.state === "connected";
  // What it last showed stays when the line drops; before that, why there's nothing.
  const [everUp, setEverUp] = useState(up);
  if (up && !everUp) setEverUp(true);
  const insets = useSafeAreaInsets();
  const headerOffset = useHeaderOffset();
  const term = useRef<TerminalHandle>(null);
  const size = useRef<{ cols: number; rows: number } | null>(null);
  const attachedRef = useRef(false);
  const ctrl = useRef(false);
  const appCursor = useRef(false);
  const [ctrlOn, setCtrlOn] = useState(false);
  // The saved text size, read before the page is made (null until then).
  const [scale, setScale] = useState<number | null>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const [ended, setEnded] = useState<number | null | undefined>(undefined);
  const keyboard = useKeyboardUp(true);
  /** Why it couldn't attach, till it does. */
  const [failed, setFailed] = useState("");
  const session = tab ? { Terminal: id } : { Agent: id };
  const dictation = useDictation(hostId);

  useEffect(() => {
    void AsyncStorage.getItem(SCALE_KEY).then((v) => setScale(readScale(v)));
  }, []);

  // Output for this session goes straight to the page, still base64.
  useEffect(() => {
    const offPty = c.onPty(session, (chunk) => term.current?.post({ type: "write", data: chunk.data }));
    const offExit = c.onExit(session, (code) => setEnded(code));
    return () => {
      offPty();
      offExit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, id]);

  const doAttach = useCallback(() => {
    if (attachedRef.current || !size.current || !up) return;
    attachedRef.current = true;
    term.current?.post({ type: "reset" });
    setEnded(undefined);
    setFailed("");
    void c.attach(session, size.current).catch((e) => {
      attachedRef.current = false;
      setFailed(errText(e));
    });
    if (!tab) noteSize(hostId, id, size.current.cols, size.current.rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, id, up]);

  // Attached while shown and the hub is up; a reconnect attaches afresh
  // (the old socket's attachment went with it).
  useEffect(() => {
    if (!up) attachedRef.current = false;
    else doAttach();
  }, [up, doAttach]);
  useEffect(
    () => () => {
      if (attachedRef.current) void c.detach(session).catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hostId, id],
  );

  const onMessage = useCallback(
    (m: FromPage) => {
      if (m.type === "ready" || m.type === "resize") {
        const first = !size.current;
        // Made again under us: iOS ends a page it wants the memory of. It
        // comes back empty, at the size of text it first had.
        if (m.type === "ready" && !first) {
          if (attachedRef.current) void c.detach(session).catch(() => {});
          attachedRef.current = false;
          term.current?.post({ type: "font", size: scaledSize(BASE_FONT, scaleRef.current ?? 100) });
        }
        size.current = { cols: m.cols, rows: m.rows };
        if (first || !attachedRef.current) doAttach();
        else {
          void c.resize(session, size.current);
          if (!tab) noteSize(hostId, id, m.cols, m.rows);
        }
      } else if (m.type === "input") {
        const t = typedWithCtrl(ctrl.current, m.data);
        if (ctrl.current !== t.armed) {
          ctrl.current = t.armed;
          setCtrlOn(t.armed);
        }
        void c.sendInput(session, t.data);
      } else if (m.type === "mode") appCursor.current = m.appCursor;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hostId, id, doAttach],
  );

  const typeHeard = (words: string) =>
    void c.sendInput(session, words).catch((e) => toast(`Not typed: ${errText(e)}`, 20_000, undefined, { label: "Try again", keep: true, run: () => typeHeard(words) }));
  const press = (k: TermKeyId) => void c.sendInput(session, keyBytes(k, appCursor.current));
  const close = async () => {
    try {
      await c.request("CloseTerminal", { id });
      haptic.ok();
      if (router.canGoBack()) router.back();
    } catch (e) {
      haptic.warn();
      toast(errText(e));
    }
  };

  const size_ = (dir: 1 | -1) => {
    const next = stepScale(scale ?? 100, dir);
    setScale(next);
    void AsyncStorage.setItem(SCALE_KEY, String(next));
    term.current?.post({ type: "font", size: scaledSize(BASE_FONT, next) });
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.term }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={headerOffset}>
      <Stack.Screen
        options={{
          title: name ?? "Terminal",
          headerStyle: { backgroundColor: C.term },
        }}
      />
      {tab ? <HeaderTools tools={[{ id: "more", symbol: "ellipsis", glyph: "more", label: "Terminal: actions", menu: [[{ label: "Close terminal", symbol: "xmark", destructive: true, onPress: () => void close() }]] }]} /> : null}
      <OfflineBar hosts={[hostId]} said={!everUp} />
      {ended !== undefined && (
        <Text style={styles.ended}>{`The session ended${ended === null ? "" : ` (exit ${ended})`}.${tab ? "" : " Send a reply to start it again."}`}</Text>
      )}
      <View style={{ flex: 1 }}>
        {scale === null ? null : <TerminalView ref={term} fontSize={scaledSize(BASE_FONT, scale)} onMessage={onMessage} />}
        {/* Over it, never in its place: the page under it is what says its size. */}
        {everUp ? null : (
          <View style={styles.reaching}>
            <Reaching hosts={[hostId]} rows={6} label="Connecting" />
          </View>
        )}
        {everUp && failed ? (
          <View style={styles.reaching}>
            <ReadNotice subject="the terminal" error={failed} hint={null} onAgain={doAttach} />
          </View>
        ) : null}
      </View>
      <View pointerEvents={up ? "auto" : "none"} accessibilityElementsHidden={!up} style={{ opacity: up ? 1 : 0.4, paddingBottom: keyboard ? 0 : insets.bottom, backgroundColor: C.panel, flexDirection: "row", alignItems: "center" }}>
        {dictation && (
          <View style={{ paddingLeft: 8 }}>
            {/* What's said is typed into the terminal, not sent: ⏎ sends it. */}
            <Mic hostId={hostId} size={36} onText={typeHeard} />
          </View>
        )}
        <View style={{ flex: 1 }}>
        <TermKeys
          ctrl={ctrlOn}
          onCtrl={() => {
            ctrl.current = !ctrl.current;
            setCtrlOn(ctrl.current);
          }}
          onKey={press}
          onSize={size_}
          onKeyboard={() => {
            term.current?.post({ type: keyboard ? "blur" : "focus" });
          }}
        />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  reaching: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: C.term, padding: 16 },
  ended: { color: C.muted, fontSize: T.note, padding: 10, backgroundColor: C.panel, textAlign: "center" },
});
