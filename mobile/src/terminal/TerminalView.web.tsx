// The web build's terminal: the same page in an iframe, messages by
// postMessage. Only for the dev loop and screenshots.
import { createElement, forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { View } from "react-native";
import { parseFromPage, terminalHtml } from "./page";
import type { TerminalHandle, TerminalProps } from "./TerminalView";
import { C } from "@/theme";

export type { TerminalHandle, TerminalProps } from "./TerminalView";

export const TerminalView = forwardRef<TerminalHandle, TerminalProps>(function TerminalView({ fontSize, onMessage, style }, ref) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => terminalHtml(fontSize), []);
  const latest = useRef(onMessage);
  latest.current = onMessage;
  useImperativeHandle(ref, () => ({ post: (m) => frame.current?.contentWindow?.postMessage(JSON.stringify(m), "*") }), []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = parseFromPage((e.data as { observatoryTerminal?: string })?.observatoryTerminal);
      if (m) latest.current(m);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  return (
    <View style={[{ flex: 1, backgroundColor: C.term }, style]}>
      {createElement("iframe", {
        ref: frame,
        srcDoc: html,
        title: "Terminal",
        style: { border: 0, width: "100%", height: "100%", background: C.term },
      })}
    </View>
  );
});
