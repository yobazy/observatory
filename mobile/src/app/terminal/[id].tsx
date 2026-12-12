// A thread's terminal, or a terminal tab of its own (`kind=terminal`, from
// New task's Terminal only or a shell opened on a machine, shell.ts): xterm
// in a WebView, fed by the daemon's pty events for the session, with the key
// row under it. Attached while shown, sized to the phone; the Mac's own
// terminal sizes it back when it looks. A tab's ⋯ closes it.
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { keyBytes, readScale, scaledSize, stepScale, typedWithCtrl, type TermKeyId } from "@shared/web/termKeyBytes";
import { useApp } from "@/nebula/store";
import { attach, detach, errText, onExit, onPty, request, resize, sendInput } from "@/nebula/client";
import { shellPlace } from "@/nebula/shell";
import { toast } from "@/nebula/toast";
import { Sheet } from "@/components/Sheet";
import { haptic } from "@/lib/haptics";
import { noteSize } from "@/nebula/screen";
import { TerminalView, type TerminalHandle } from "@/terminal/TerminalView";
import type { FromPage } from "@/terminal/page";
import { TermKeys } from "@/components/TermKeys";
import { OfflineBar } from "@/components/OfflineBar";
import { C } from "@/theme";
import { Mic, useDictation } from "@/components/Mic";

const BASE_FONT = 12;
const SCALE_KEY = "observatory.termScale";

export default function Terminal() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const tab = kind === "terminal";
  // A tab is titled by where it is (its name is "phone" or the Mac's).
  const name = useApp((s) => (tab ? (shellPlace(s.world, s.world.terminals[id]) ?? s.world.terminals[id]?.name) : s.world.agents[id]?.name));
  const [menu, setMenu] = useState(false);
  const up = useApp((s) => s.socket === "up" && s.world.loaded);
  const insets = useSafeAreaInsets();
  const term = useRef<TerminalHandle>(null);
  const size = useRef<{ cols: number; rows: number } | null>(null);
  const attachedRef = useRef(false);
  const ctrl = useRef(false);
  const appCursor = useRef(false);
  const [ctrlOn, setCtrlOn] = useState(false);
  // The saved text size, read before the page is made (null until then).
  const [scale, setScale] = useState<number | null>(null);
  const [ended, setEnded] = useState<number | null | undefined>(undefined);
  const [keyboard, setKeyboard] = useState(false);
  const session = tab ? { Terminal: id } : { Agent: id };
  const dictation = useDictation();

  useEffect(() => {
    void AsyncStorage.getItem(SCALE_KEY).then((v) => setScale(readScale(v)));
  }, []);

  // Output for this session goes straight to the page, still base64.
  useEffect(() => {
    const offPty = onPty(session, (chunk) => term.current?.post({ type: "write", data: chunk.data }));
    const offExit = onExit(session, (code) => setEnded(code));
    return () => {
      offPty();
      offExit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const doAttach = useCallback(() => {
    if (attachedRef.current || !size.current || !up) return;
    attachedRef.current = true;
    term.current?.post({ type: "reset" });
    setEnded(undefined);
    void attach(session, size.current).catch(() => (attachedRef.current = false));
    if (!tab) noteSize(id, size.current.cols, size.current.rows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, up]);

  // Attached while shown and the hub is up; a reconnect attaches afresh
  // (the old socket's attachment went with it).
  useEffect(() => {
    if (!up) attachedRef.current = false;
    else doAttach();
  }, [up, doAttach]);
  useEffect(
    () => () => {
      if (attachedRef.current) void detach(session).catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );

  const onMessage = useCallback(
    (m: FromPage) => {
      if (m.type === "ready" || m.type === "resize") {
        const first = !size.current;
        size.current = { cols: m.cols, rows: m.rows };
        if (first || !attachedRef.current) doAttach();
        else {
          void resize(session, size.current);
          if (!tab) noteSize(id, m.cols, m.rows);
        }
      } else if (m.type === "input") {
        const t = typedWithCtrl(ctrl.current, m.data);
        if (ctrl.current !== t.armed) {
          ctrl.current = t.armed;
          setCtrlOn(t.armed);
        }
        void sendInput(session, t.data);
      } else if (m.type === "mode") appCursor.current = m.appCursor;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, doAttach],
  );

  const press = (k: TermKeyId) => void sendInput(session, keyBytes(k, appCursor.current));
  const close = async () => {
    try {
      await request("CloseTerminal", { id });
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
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.term }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}>
      <Stack.Screen
        options={{
          title: name ?? "Terminal",
          headerStyle: { backgroundColor: C.term },
          headerRight: tab
            ? () => (
                <Pressable onPress={() => setMenu(true)} hitSlop={10} accessibilityLabel="Terminal: actions" style={styles.more}>
                  <Text style={styles.moreText}>⋯</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <Sheet open={menu} title={name ?? "Terminal"} onClose={() => setMenu(false)} groups={[[{ label: "Close terminal", destructive: true, onPress: () => void close() }]]} />
      <OfflineBar />
      {ended !== undefined && (
        <Text style={styles.ended}>{`The session ended${ended === null ? "" : ` (exit ${ended})`}.${tab ? "" : " Send a reply to start it again."}`}</Text>
      )}
      {scale === null ? <View style={{ flex: 1 }} /> : <TerminalView ref={term} fontSize={scaledSize(BASE_FONT, scale)} onMessage={onMessage} />}
      <View style={{ paddingBottom: keyboard ? 0 : insets.bottom, backgroundColor: C.panel, flexDirection: "row", alignItems: "center" }}>
        {dictation && (
          <View style={{ paddingLeft: 8 }}>
            {/* What's said is typed into the terminal, not sent: ⏎ sends it. */}
            <Mic size={36} onText={(heard) => void sendInput(session, heard)} />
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
            setKeyboard(!keyboard);
          }}
        />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  more: { paddingHorizontal: 6 },
  moreText: { color: C.muted, fontSize: 22 },
  ended: { color: C.muted, fontSize: 13, padding: 10, backgroundColor: C.panel, textAlign: "center" },
});
